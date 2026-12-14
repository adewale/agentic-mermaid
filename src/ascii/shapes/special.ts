// ============================================================================
// Special shape metrics — subroutine and cylinder
// ============================================================================
//
// These shapes need more cells than the plain box for their cue: the
// subroutine's inner bars and the cylinder's rims. draw.ts paints the cue.

import { splitLines } from '../multiline-utils.ts'
import { visualWidth } from '../width.ts'
import type { ShapeRenderer, ShapeDimensions, ShapeRenderOptions } from './types.ts'
import { getBoxAttachmentPoint } from './rectangle.ts'

/**
 * Subroutine metrics — two extra columns each side for the double border.
 */
export const subroutineRenderer: ShapeRenderer = {
  getDimensions(label: string, options: ShapeRenderOptions): ShapeDimensions {
    const lines = splitLines(label)
    const maxLineWidth = Math.max(...lines.map(l => visualWidth(l)), 0)
    const lineCount = lines.length

    const innerWidth = 2 * options.padding + maxLineWidth
    const width = innerWidth + 4  // Double borders on each side
    const innerHeight = lineCount + 2 * options.padding
    const height = innerHeight + 2

    return {
      width,
      height,
      labelArea: {
        x: 2 + options.padding,
        y: 1 + options.padding,
        width: maxLineWidth,
        height: lineCount,
      },
      gridColumns: [2, innerWidth, 2],
      gridRows: [1, innerHeight, 1],
    }
  },

  getAttachmentPoint: getBoxAttachmentPoint,
}

/**
 * Cylinder (database) metrics. The painted box spans the top and middle grid
 * rows plus the bottom border cell; the rim rows sit directly inside the top
 * and bottom borders (see cylinderRimRows), so the label band between them
 * keeps the same padding as a box:
 *   ╭─────╮
 *   │─────│
 *   │     │
 *   │ DB  │
 *   │     │
 *   │─────│
 *   ╰─────╯
 */
export const cylinderRenderer: ShapeRenderer = {
  getDimensions(label: string, options: ShapeRenderOptions): ShapeDimensions {
    const lines = splitLines(label)
    const maxLineWidth = Math.max(...lines.map(l => visualWidth(l)), 0)
    const lineCount = lines.length

    const innerWidth = 2 * options.padding + maxLineWidth
    const width = innerWidth + 2
    const innerHeight = lineCount + 2 * options.padding + 2  // Two rims around the padded label
    const height = innerHeight + 2

    return {
      width,
      height,
      labelArea: {
        x: 1 + options.padding,
        y: 2 + options.padding,
        width: maxLineWidth,
        height: lineCount,
      },
      gridColumns: [1, innerWidth, 1],
      // The painted box covers the top and middle rows plus one border cell,
      // so the bottom row holds only that border; the bottom rim belongs to
      // the middle row, as the top rim belongs to the top row.
      gridRows: [2, innerHeight - 1, 1],
    }
  },

  getAttachmentPoint: getBoxAttachmentPoint,
}
