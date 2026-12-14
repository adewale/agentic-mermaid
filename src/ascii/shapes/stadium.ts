// ============================================================================
// Stadium (pill) shape metrics — a box with room for the rounded ends
// ============================================================================

import { splitLines } from '../multiline-utils.ts'
import { visualWidth } from '../width.ts'
import type { ShapeRenderer, ShapeDimensions, ShapeRenderOptions } from './types.ts'
import { getBoxAttachmentPoint } from './rectangle.ts'

/**
 * Stadium (pill) metrics: one extra column each side for the `(` `)` cue.
 *   (──────────)
 *   │  Label   │
 *   (──────────)
 */
export const stadiumRenderer: ShapeRenderer = {
  getDimensions(label: string, options: ShapeRenderOptions): ShapeDimensions {
    const lines = splitLines(label)
    const maxLineWidth = Math.max(...lines.map(l => visualWidth(l)), 0)
    const lineCount = lines.length

    const innerWidth = 2 * options.padding + maxLineWidth
    const width = innerWidth + 4  // Extra for rounded ends
    const innerHeight = lineCount + 2 * options.padding
    const height = Math.max(innerHeight + 2, 3)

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
