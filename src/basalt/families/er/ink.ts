/** The ink of er cards and frames, as routing, captions and arches keep clear
 * of it. */
import { rectangleFromEdges, type Rectangle } from '../../../shared/rectangle.ts'
import type { ErBox } from './positioned.ts'

/** The border width of a card or frame: the authored `stroke-width`, 0
 * included, or else its own. */
export const erBorderWidth = (paint: Readonly<Record<string, string>> | undefined, own: number): number => {
  const width = Number.parseFloat(paint?.['stroke-width'] ?? '')
  return width >= 0 ? width : own
}
/** A card's outline with its border. */
export const erCardInk = (box: ErBox, borderWidth: number): Rectangle => {
  const half = borderWidth / 2
  return rectangleFromEdges(box.x - half, box.y - half, box.x + box.width + half, box.y + box.height + half)
}
/** A frame's header band and its four border strips. */
export function erFrameInk({ x, y, width, height }: ErBox, { headerHeight, borderWidth }: { headerHeight: number; borderWidth: number }): { header: Rectangle; left: Rectangle; right: Rectangle; top: Rectangle; bottom: Rectangle } {
  const right = x + width, bottom = y + height, half = borderWidth / 2
  return {
    header: rectangleFromEdges(x, y, right, y + headerHeight),
    left: rectangleFromEdges(x - half, y - half, x + half, bottom + half),
    right: rectangleFromEdges(right - half, y - half, right + half, bottom + half),
    top: rectangleFromEdges(x - half, y - half, right + half, y + half),
    bottom: rectangleFromEdges(x - half, bottom - half, right + half, bottom + half),
  }
}
