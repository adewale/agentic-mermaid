// Basalt's group frame paint operations: each subgraph's body, header band,
// authored outline and divider, its title, the separators between its
// concurrency regions and its nested groups, inside the group's semantic
// wrapper; and Swimlane pool lanes, whose lanes share their dividers. The
// shared kernels (header layout, lane paths, colour compositing, boundary
// points) are called on Basalt's own group rows; nothing here reads a
// positioned graph or the old group painters.
import { contrastTextColor } from '../../color-resolver.ts'
import { authoredStrokeDasharray } from '../../graph-shape-style.ts'
import type { GraphGroupDrawingFactory, GraphGroupDrawingMetadata } from '../../scene/drawing.ts'
import { groupLanePathData, type GroupLaneFrame, type GroupLanePathProgram } from '../../scene/group-lane-path.ts'
import { pointOnRoutingBoundary } from '../../shape-outline.ts'
import { compositeCssColor, toHex } from '../../shared/color-math.ts'
import type { Rectangle } from '../../shared/rectangle.ts'
import type { ResolvedRenderStyle } from '../../styles.ts'
import { resolvedColorValue, type DiagramColors } from '../../theme.ts'
import type { BasaltMarks } from './marks.ts'
import { groupFieldProgram } from './nodes.ts'
import { writerStrokeWidth } from '../../shared/css-pixel-length.ts'

type Groups<T> = GraphGroupDrawingFactory<T, number>
type ShapeFields<T> = Parameters<BasaltMarks<T>['shape']>[0]
interface Context { readonly style: ResolvedRenderStyle; readonly colors: DiagramColors; readonly styleHeader: boolean; readonly backdrop?: string }
interface Corners { readonly tl: boolean; readonly tr: boolean; readonly br: boolean; readonly bl: boolean }
interface PoolLane { readonly tinted: boolean; readonly corners: Corners }
const NO_CORNERS: Corners = { tl: false, tr: false, br: false, bl: false }
const hasCorner = (c: Corners) => c.tl || c.tr || c.br || c.bl

/** A group's diagnostic children, distinct from its semantic owner. */
export function groupChildIds(id: string) {
  return { frame: `group-rect:${id}`, header: `group-header:${id}`, outline: `group-outline:${id}`, divider: `group-divider:${id}`, label: `group-label:${id}`, separator: (index: number) => `region-separator:${id}:${index}` }
}

/** The colour a group's children sit on: its fill over its backdrop. */
function groupSurface(fill: string, colors: DiagramColors, backdrop?: string): string | undefined {
  if (fill === 'none') return backdrop
  const composite = compositeCssColor(resolvedColorValue(fill, colors) ?? fill, backdrop ?? '')
  return composite ? toHex(...composite) : undefined
}

/** The pool's outer corners a lane holds. Lanes titled at their side stack
 * down the pool, so its first lane holds the top corners and its last the
 * bottom ones; lanes titled across the top sit side by side. */
function poolLaneCorners(group: Pick<GraphGroupDrawingMetadata, 'sideHeader'>, first: boolean, last: boolean): Corners {
  return group.sideHeader ? { tl: first, tr: first, br: last, bl: last } : { tl: first, tr: last, br: last, bl: first }
}
/** The lane's corners its title band shares: the band's outer side. */
function bandCorners(group: Pick<GraphGroupDrawingMetadata, 'sideHeader'>, c: Corners): Corners {
  const side = group.sideHeader?.side
  return side === 'left' ? { ...NO_CORNERS, tl: c.tl, bl: c.bl } : side === 'right' ? { ...NO_CORNERS, tr: c.tr, br: c.br } : { ...NO_CORNERS, tl: c.tl, tr: c.tr }
}
/** The look's group radius, no larger than the lane or its band allows. */
function clampedPoolRadius(frame: Readonly<{ width: number; height: number }>, sideHeader: boolean, band: Rectangle, radius: number): number {
  return Math.max(0, Math.min(radius, frame.width / 2, frame.height / 2, sideHeader ? band.width : band.height))
}

/** One line in each gap between adjacent concurrency regions, spanning the
 * composite's inner extent. The axis follows the region boxes themselves
 * (side by side: vertical lines; stacked: horizontal ones). */
function regionSeparators<T>(reference: number, groups: Groups<T>, headerHeight: number): Array<{ index: number; x1: number; y1: number; x2: number; y2: number }> {
  const group = groups.frame(reference), regions = groups.children(reference).filter(child => groups.metadata(child).concurrencyRegion)
  if (regions.length < 2) return []
  const spread = (at: (g: number) => number): number => Math.max(...regions.map(at)) - Math.min(...regions.map(at))
  const sideBySide = spread(g => { const frame = groups.frame(g); return frame.x + frame.width / 2 }) >= spread(g => { const frame = groups.frame(g); return frame.y + frame.height / 2 })
  const sorted = [...regions].sort((a, b) => sideBySide ? groups.frame(a).x - groups.frame(b).x : groups.frame(a).y - groups.frame(b).y)
  const inset = 4, out: Array<{ index: number; x1: number; y1: number; x2: number; y2: number }> = []
  for (let i = 1; i < sorted.length; i++) {
    const prev = groups.frame(sorted[i - 1]!), next = groups.frame(sorted[i]!)
    if (sideBySide) { const x = (prev.x + prev.width + next.x) / 2; out.push({ index: i - 1, x1: x, y1: group.y + headerHeight + inset, x2: x, y2: group.y + group.height - inset }) }
    else { const y = (prev.y + prev.height + next.y) / 2; out.push({ index: i - 1, x1: group.x + inset, y1: y, x2: group.x + group.width - inset, y2: y }) }
  }
  return out
}

function paintGroup<T>(marks: BasaltMarks<T>, groups: Groups<T>, reference: number, context: Context, parentId?: string, poolLane?: PoolLane): T {
  const group = groups.metadata(reference), frame = groups.frame(reference), childRefs = groups.children(reference)
  const { style, colors, styleHeader, backdrop } = context, ids = groupChildIds(group.id)
  // A concurrency region draws no box or header: its parent composite draws
  // the separators between regions. Nested composites still draw.
  if (group.concurrencyRegion) {
    return marks.graphSubgraphGroup({ kind: 'concurrency-region', id: `group:${group.id}`, publicId: group.id, ...(parentId ? { parentId } : {}), poolLane: false, sideHeader: false,
      children: childRefs.map(child => ({ indent: 0, node: paintGroup(marks, groups, child, context, group.id) })) },
    groupFieldProgram(`group:${group.id}`, 'group', { id: group.id, role: 'group', classNames: ['concurrency-region'] }))
  }
  const shape = (fields: ShapeFields<T>, sourceBody: 'full-frame' | 'derived' = 'derived', path?: GroupLanePathProgram<GroupLaneFrame, Rectangle>): T => groups.shape(marks, reference, fields, sourceBody, path)
  const { block: headerBlock, band, title, angle } = groups.header(reference, style)
  const headerHeight = band.height, children: Array<{ node: T; indent: number }> = []

  // Group paint is local to these marks. The State composite header keeps its
  // own fill. A pool lane fills its body and band only: its outline is drawn
  // once, below, so lanes tiling one pool share single divider lines; only
  // the pool's outer corners take the look's group radius.
  const paint = group.inlineStyle
  const pool = group.poolLane ? poolLane ?? { tinted: false, corners: NO_CORNERS } : undefined
  const radius = pool ? 0 : style.groupCornerRadius
  const poolRadius = pool ? clampedPoolRadius(frame, Boolean(group.sideHeader), band, style.groupCornerRadius) : 0
  // A tinted lane's body lies halfway between the body and band paints; an
  // author fill wins. An author stroke or text colour names no fill.
  const bodyFill = style.groupFillColor ?? 'var(--_group-fill)', headerFill = style.groupHeaderFillColor ?? 'var(--_group-hdr)'
  const tint = !!pool?.tinted && !paint?.fill && ![bodyFill, headerFill].some(fill => fill === 'none' || fill === 'transparent')
  const rectFill = paint?.fill ?? (tint ? `color-mix(in srgb, ${headerFill} 50%, ${bodyFill})` : bodyFill)
  const rectStroke = paint?.stroke ?? style.groupBorderColor ?? 'var(--_node-stroke)'
  const border = { stroke: rectStroke, strokeWidth: writerStrokeWidth(paint?.['stroke-width']) ?? String(style.groupLineWidth), strokeDasharray: styleHeader ? authoredStrokeDasharray(paint?.['stroke-dasharray']) ?? undefined : undefined }
  const authoredFill = styleHeader && paint?.fill !== undefined
  let surface: string | undefined
  if (pool) {
    const bodyPath: GroupLanePathProgram<GroupLaneFrame, Rectangle> | undefined = poolRadius > 0 && hasCorner(pool.corners) ? { kind: 'corner-rounded-rect', frame, radius: poolRadius, corners: pool.corners } : undefined
    children.push({ indent: 2, node: shape({ id: ids.frame, role: 'group',
      geometry: bodyPath ? { kind: 'path', d: groupLanePathData(bodyPath) } : { kind: 'rect', x: frame.x, y: frame.y, width: frame.width, height: frame.height, rx: 0, ry: 0 },
      paint: { fill: rectFill, stroke: 'none' } }, 'derived', bodyPath) })
    const headerPath: GroupLanePathProgram<GroupLaneFrame, Rectangle> = { kind: 'corner-rounded-rect', frame: { x: band.x, y: band.y, width: band.width, height: band.height }, radius: poolRadius, corners: bandCorners(group, pool.corners) }
    children.push({ indent: 2, node: shape({ id: ids.header, role: 'group-header', geometry: { kind: 'path', d: groupLanePathData(headerPath) }, paint: { fill: headerFill, stroke: 'none' } }, 'derived', headerPath) })
    const outlinePath: GroupLanePathProgram<GroupLaneFrame, Rectangle> = { kind: 'pool-lane-outline', frame, metadata: group, band, radius: poolRadius, corners: pool.corners }
    children.push({ indent: 2, node: shape({ id: ids.outline, role: 'group', geometry: { kind: 'path', d: groupLanePathData(outlinePath) }, paint: { fill: 'none', ...border } }, 'derived', outlinePath) })
    if (childRefs.length) surface = groupSurface(rectFill, colors, backdrop)
  } else {
    const rect = { kind: 'rect' as const, x: frame.x, y: frame.y, width: frame.width, height: frame.height, rx: radius, ry: radius }
    const authoredBorder = styleHeader && (paint?.stroke !== undefined || paint?.['stroke-width'] !== undefined || paint?.['stroke-dasharray'] !== undefined)
    // A distinct header fill is drawn before a shared authored perimeter:
    // coincident strokes or translucent fills painted twice change their ink.
    const separateBorder = authoredBorder && !authoredFill
    children.push({ indent: 2, node: shape({ id: ids.frame, role: 'group', geometry: rect, paint: separateBorder ? { fill: rectFill, stroke: 'none' } : { fill: rectFill, ...border } }, 'full-frame') })
    if (!authoredFill) {
      const side = group.sideHeader
      children.push({ indent: 2, node: groups.band(marks, reference, { id: ids.header, x: side ? band.x : frame.x, y: side ? band.y : frame.y, width: side ? band.width : frame.width, height: side ? band.height : headerHeight, radius,
        ...(side ? { side: side.side } : {}), paint: { fill: headerFill, ...(separateBorder ? { stroke: 'none' } : border) } }) })
    }
    if (separateBorder) children.push({ indent: 2, node: shape({ id: ids.outline, role: 'group', owner: { id: group.id, role: 'group' }, geometry: rect, paint: { fill: 'none', ...border } }, 'full-frame') })
    if ((authoredFill || separateBorder) && !group.sideHeader) {
      const y = frame.y + headerHeight, rx = Math.min(rect.rx, rect.width / 2), ry = Math.min(rect.ry, rect.height / 2)
      const left = rx > 0 && ry > 0 ? pointOnRoutingBoundary({ ...rect, rx, ry }, 'W', y)?.x ?? rect.x : rect.x
      children.push({ indent: 2, node: shape({ id: ids.divider, role: 'group-header', geometry: { kind: 'line', x1: left, y1: y, x2: rect.x + rect.width - (left - rect.x), y2: y }, paint: border }) })
    }
    surface = authoredFill || childRefs.length ? groupSurface(rectFill, colors, backdrop) : undefined
  }

  // The title sits on the header strip, not on a pool lane's (authored) body.
  // A turned title (a side band's) is centred on its box and turned about it.
  const headerTextColor = paint?.color ?? (authoredFill && surface && !pool ? contrastTextColor(surface) : undefined) ?? style.groupTextColor ?? 'var(--_text-sec)'
  const centre = { x: title.x + title.width / 2, y: title.y + title.height / 2 }
  children.push({ indent: 2, node: groups.text(marks, reference, { id: ids.label, role: 'group-header', text: headerBlock.text, block: headerBlock,
    x: angle ? centre.x : title.x, y: centre.y, fontSize: style.groupHeaderFontSize, anchor: angle ? 'middle' : 'start', paint: { fill: headerTextColor },
    ...(angle ? { transform: { kind: 'rotate' as const, angle, cx: centre.x, cy: centre.y } } : {}) }) })
  for (const sep of regionSeparators(reference, groups, headerHeight)) {
    children.push({ indent: 2, node: shape({ id: ids.separator(sep.index), role: 'group', geometry: { kind: 'line', x1: sep.x1, y1: sep.y1, x2: sep.x2, y2: sep.y2 },
      paint: { stroke: rectStroke, strokeWidth: String(style.groupLineWidth), strokeDasharray: '6 4' }, attributes: { className: 'region-separator' } }) })
  }
  for (const child of childRefs) children.push({ indent: 0, node: paintGroup(marks, groups, child, { ...context, backdrop: surface }, group.id) })
  return marks.graphSubgraphGroup({ kind: 'subgraph', id: `group:${group.id}`, publicId: group.id, label: group.label, ...(parentId ? { parentId } : {}), poolLane: Boolean(group.poolLane), sideHeader: Boolean(group.sideHeader), children },
    groupFieldProgram(`group:${group.id}`, 'group', { id: group.id, role: 'group', classNames: ['subgraph'] }))
}

/** Paint every root group with its nested groups, in root order. Every
 * second Swimlane lane's body is tinted, so a long lane reads along its
 * length; the pool's first and last lanes round its outer corners.
 * `styleHeader` is false for State, whose composite header keeps its look. */
export function paintGroups<T>(marks: BasaltMarks<T>, roots: readonly number[], groups: Groups<T>, style: ResolvedRenderStyle, colors: DiagramColors, styleHeader: boolean, transparent: boolean): T[] {
  const context: Context = { style, colors, styleHeader, backdrop: transparent ? undefined : groupSurface(colors.bg, colors) }
  return roots.map((reference, index) => {
    const group = groups.metadata(reference)
    const pool = group.poolLane && { tinted: index % 2 === 1, corners: poolLaneCorners(group, index === 0, !group.poolLane.openSide) }
    return paintGroup(marks, groups, reference, context, undefined, pool)
  })
}
