/** The ink of er cards and frames, as routing, captions and arches keep clear
 * of it. */
import { rectangleFromEdges, type Rectangle } from '../../../shared/rectangle.ts'
import type { ErBox } from './positioned.ts'

/** A card's outline with its border. */
export const erCardInk = (box: ErBox, borderWidth: number): Rectangle => {
  const half = borderWidth / 2
  return rectangleFromEdges(box.x - half, box.y - half, box.x + box.width + half, box.y + box.height + half)
}
/** Half the width of a frame's border. */
export const ER_FRAME_HALF = .75
/** A frame's header band and its four border strips. */
export function erFrameInk({ x, y, width, height }: ErBox, headerHeight: number): { header: Rectangle; left: Rectangle; right: Rectangle; top: Rectangle; bottom: Rectangle } {
  const right = x + width, bottom = y + height, half = ER_FRAME_HALF
  return {
    header: rectangleFromEdges(x, y, right, y + headerHeight),
    left: rectangleFromEdges(x - half, y - half, x + half, bottom + half),
    right: rectangleFromEdges(right - half, y - half, right + half, bottom + half),
    top: rectangleFromEdges(x - half, y - half, right + half, y + half),
    bottom: rectangleFromEdges(x - half, bottom - half, right + half, bottom + half),
  }
}
