import type { PixelTextBlock } from './shared/prepared-text.ts'
import type { ResolvedRenderStyle } from './styles.ts'
import { resolveLabelContent } from './shared/display-text.ts'
import { graphTextBlock } from './graph-text.ts'
import type { Point, PositionedGroup } from './types.ts'

type HeaderRect = { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

/** Painted header geometry of a graph group: the band the renderer fills
 * across the top of the frame and the start-anchored, vertically centred
 * title ink inside it. Renderer, certification and family routers read these
 * rects, so the reserved header is the header that is drawn. */
export function graphGroupHeader(group: Pick<PositionedGroup, 'x' | 'y' | 'width' | 'headerHeight' | 'labelBlock' | 'label' | 'labelContent'>, style: ResolvedRenderStyle): { block: PixelTextBlock; band: HeaderRect; title: HeaderRect } {
  const block = group.labelBlock ?? graphTextBlock(resolveLabelContent(group.label, group.labelContent), style, 'group')
  const height = group.headerHeight ?? style.groupHeaderFontSize + 16 + block.height - block.lineHeight
  return {
    block,
    band: { x: group.x, y: group.y, width: group.width, height },
    title: { x: group.x + style.groupLabelPaddingX, y: group.y + height / 2 - block.height / 2, width: block.width, height: block.height },
  }
}

/** Whether a vertical run at `x` spanning `lo..hi`, on a route from `start` to
 * `end`, may cross the group's header band: the route enters or leaves the
 * group (exactly one end inside its frame) and crosses the band edge to edge
 * beside its painted title. That is the one way a route may meet a header
 * (positionedHeaderRouteFindings); a route passing through an unrelated group
 * does not get it. Without the retained title block the band stays reserved. */
export function crossesHeaderBesideTitle(group: Pick<PositionedGroup, 'x' | 'y' | 'width' | 'height' | 'headerHeight' | 'labelBlock'>, start: Point, end: Point, x: number, lo: number, hi: number, style: object): boolean {
  // Route passes carry the label-metric style; the title padding is read when present.
  const height = group.headerHeight, block = group.labelBlock, padding = (style as { readonly groupLabelPaddingX?: number }).groupLabelPaddingX
  if (!height || !(height > 0) || !block || padding === undefined) return false
  const inside = (p: Point): boolean => p.x > group.x && p.x < group.x + group.width && p.y > group.y && p.y < group.y + group.height
  if (inside(start) === inside(end)) return false
  const titleLo = group.x + padding, titleHi = titleLo + block.width
  return lo <= group.y && hi >= group.y + height && !(x > titleLo && x < titleHi)
}
