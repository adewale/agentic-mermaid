/** Architecture placement and routing constants and the small shapes the
 * stages share (moved from the original family layout). */
import { rectangleFromSize, type Rectangle } from '../../../shared/rectangle.ts'
import type { Point } from '../../../types.ts'


export const EDGE_EXIT_GAP = 16
export const GROUP_EDGE_PAD = 18
export const JUNCTION_PLACEMENT_PADDING = 6
/** The least interior an empty group keeps below its header. */
export const EMPTY_GROUP_BODY = { width: 80, height: 24 }
/** The title is drawn at this size and weight in every style (renderer.ts),
 * so the canvas reserves it at the same metrics. */
export const ARCHITECTURE_TITLE_FONT_SIZE = 18
export const ARCHITECTURE_TITLE_FONT_WEIGHT = 600
export const TITLE_Y = 20
/** Padding of the box the renderer paints behind an edge label. */
export const EDGE_LABEL_PADDING = 7
/** The least room between an edge label's box and the canvas edge. */
export const LABEL_CANVAS_MARGIN = 8
export const TITLE_SIDE_PADDING = 40

/** A positioned unit's box as it stands now. Units move during layout, so
 * read it again after a move rather than keep an earlier one. */
export function unitRectangle(unit: Pick<Rectangle, 'x' | 'y' | 'width' | 'height'>): Rectangle {
  return rectangleFromSize(unit.x, unit.y, unit.width, unit.height)
}

export interface ResolvedEndpoint {
  anchor: Point
  exit: Point
}

/** The id of a service's outline, as the drawing and the content list
 * (drawn-content-lists.ts) name it. */
export const architectureServiceOutlineId = (id: string) => `service-outline:${id}`
