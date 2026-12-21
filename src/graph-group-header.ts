import type { PixelTextBlock } from './shared/prepared-text.ts'
import type { ResolvedRenderStyle } from './styles.ts'
import { resolveLabelContent } from './shared/display-text.ts'
import { graphTextBlock } from './graph-text.ts'
import type { Point, PositionedGroup } from './types.ts'
import { segmentEntersBox } from './shared/frame-containment.ts'
import { rectangleFromSize, type Rectangle } from './shared/rectangle.ts'
import { groupTitleStartX } from './shared/group-title.ts'

/** Painted header geometry of a graph group: the band the renderer fills
 * across the top of the frame and the start-anchored, vertically centred
 * title ink inside it, or the band down the side a `sideHeader` names, with
 * the title turned a quarter turn anticlockwise (`angle` -90, reading bottom
 * to top) about the band's centre. `title` is the painted box in world
 * coordinates: for a turned title, the block's height wide and its width
 * tall. Renderer, certification and family routers read these rects, so the
 * reserved header is the header that is drawn. */
export function graphGroupHeader(group: Pick<PositionedGroup, 'x' | 'y' | 'width' | 'headerHeight' | 'labelBlock' | 'label' | 'labelContent'> & Partial<Pick<PositionedGroup, 'height' | 'sideHeader'>>, style: ResolvedRenderStyle): { block: PixelTextBlock; band: Rectangle; title: Rectangle; angle: 0 | -90 } {
  const block = group.labelBlock ?? graphTextBlock(resolveLabelContent(group.label, group.labelContent), style, 'group')
  return graphGroupHeaderFromBlock(group, block, style)
}

/** The same header geometry after actual preparation. This performs no text
 * fallback and gives no font/profile or glyph-ink attestation. */
export function graphGroupHeaderFromBlock(group: Pick<PositionedGroup, 'x' | 'y' | 'width' | 'headerHeight'> & Partial<Pick<PositionedGroup, 'height' | 'sideHeader'>>, block: PixelTextBlock, style: Pick<ResolvedRenderStyle, 'groupHeaderFontSize' | 'groupLabelPaddingX'>): { block: PixelTextBlock; band: Rectangle; title: Rectangle; angle: 0 | -90 } {
  const side = group.sideHeader
  if (side) {
    const band = rectangleFromSize(side.side === 'right' ? group.x + group.width - side.width : group.x, group.y, side.width, group.height ?? 0)
    return { block, band, angle: -90, title: rectangleFromSize(band.x + band.width / 2 - block.height / 2, band.y + band.height / 2 - block.width / 2, block.height, block.width) }
  }
  const height = group.headerHeight ?? style.groupHeaderFontSize + 16 + block.height - block.lineHeight
  return {
    block,
    angle: 0,
    band: rectangleFromSize(group.x, group.y, group.width, height),
    title: rectangleFromSize(groupTitleStartX(group.x, style), group.y + height / 2 - block.height / 2, block.width, block.height),
  }
}

/** Whether a route from `start` to `end` enters or leaves `group`: one end
 * strictly inside its frame, the other outside it. An end on the frame itself
 * (an edge to or from the group) neither enters nor leaves it, so such a route
 * keeps off its own group's header. */
export function routeEntersOrLeavesGroup(group: Pick<PositionedGroup, 'x' | 'y' | 'width' | 'height'>, start: Point, end: Point): boolean {
  const inside = (p: Point): boolean => p.x > group.x && p.x < group.x + group.width && p.y > group.y && p.y < group.y + group.height
  const outside = (p: Point): boolean => p.x < group.x - 0.5 || p.x > group.x + group.width + 0.5 || p.y < group.y - 0.5 || p.y > group.y + group.height + 0.5
  return inside(start) && outside(end) || inside(end) && outside(start)
}

/** Whether a vertical run at `x` spanning `lo..hi`, on a route from `start` to
 * `end`, may cross the group's header band: the route enters or leaves the
 * group (routeEntersOrLeavesGroup) and crosses the band edge to edge beside
 * its painted title. That is the one way a route may meet a group header
 * (positionedHeaderRouteFindings). Without the retained title block the band
 * stays reserved. */
export function crossesHeaderBesideTitle(group: Pick<PositionedGroup, 'x' | 'y' | 'width' | 'height' | 'headerHeight' | 'labelBlock'>, start: Point, end: Point, x: number, lo: number, hi: number, style: object): boolean {
  // Route passes carry the label-metric style; the title padding is read when present.
  const height = group.headerHeight, block = group.labelBlock, padding = (style as { readonly groupLabelPaddingX?: number }).groupLabelPaddingX
  if (!height || !(height > 0) || !block || padding === undefined || !routeEntersOrLeavesGroup(group, start, end)) return false
  const titleLo = group.x + padding, titleHi = titleLo + block.width
  return lo <= group.y && hi >= group.y + height && !(x > titleLo && x < titleHi)
}

/** Whether `points` breaks the header rule for `group`'s band of `height`
 * (its own band only; callers walk nested groups and decide what a missing or
 * invalid height means): the route ends inside the band, travels inside it, or
 * crosses it other than by crossesHeaderBesideTitle. */
export function routeBreaksHeader(points: readonly Point[], group: Pick<PositionedGroup, 'x' | 'y' | 'width' | 'height' | 'headerHeight' | 'labelBlock'>, height: number, style: object): boolean {
  if (!(height > 0) || !(group.width > 0) || points.length === 0) return false
  const start = points[0]!, end = points.at(-1)!
  const inBand = (p: Point): boolean => p.x > group.x && p.x < group.x + group.width && p.y > group.y && p.y < group.y + height
  if (inBand(start) || inBand(end)) return true
  for (let i = 1; i < points.length; i++) if (runBreaksHeader(group, height, start, end, points[i - 1]!, points[i]!, style)) return true
  return false
}

/** Whether the run `a`-`b` of a route from `start` to `end` breaks the header
 * rule for `group`'s band of `height`: it meets the band's open interior
 * other than by crossesHeaderBesideTitle. A producer proving one run (a lane)
 * reads this; routeBreaksHeader applies it to every run of a route. */
export function runBreaksHeader(group: Pick<PositionedGroup, 'x' | 'y' | 'width' | 'height' | 'headerHeight' | 'labelBlock'>, height: number, start: Point, end: Point, a: Point, b: Point, style: object): boolean {
  if (!(height > 0) || !(group.width > 0)) return false
  if (!segmentEntersBox(a.x, a.y, b.x, b.y, rectangleFromSize(group.x, group.y, group.width, height))) return false
  return a.x !== b.x || !crossesHeaderBesideTitle({ ...group, headerHeight: height }, start, end, a.x, Math.min(a.y, b.y), Math.max(a.y, b.y), style)
}
