// ============================================================================
// State pseudo-state metrics — UML start and end states
// ============================================================================

import type { DrawingCoord, Direction } from '../types.ts'
import { Up, Down, Left, Right, UpperLeft, UpperRight, LowerLeft, LowerRight } from '../types.ts'
import type { ShapeRenderer, ShapeDimensions, ShapeRenderOptions } from './types.ts'
import { dirEquals } from '../edge-routing.ts'

/**
 * State start pseudo-state metrics — a compact box whose corner cue is the
 * filled circle (corners.ts). This represents the UML initial pseudo-state.
 */
export const stateStartRenderer: ShapeRenderer = {
  getDimensions(_label: string, _options: ShapeRenderOptions): ShapeDimensions {
    // Start state is a 5x3 rounded box with centered symbol
    const width = 5
    const height = 3

    return {
      width,
      height,
      labelArea: { x: 2, y: 1, width: 1, height: 1 },
      gridColumns: [1, 3, 1],
      gridRows: [1, 1, 1],
    }
  },

  getAttachmentPoint(
    dir: Direction,
    dimensions: ShapeDimensions,
    baseCoord: DrawingCoord
  ): DrawingCoord {
    const { width, height } = dimensions
    const centerX = baseCoord.x + Math.floor(width / 2)
    const centerY = baseCoord.y + Math.floor(height / 2)

    if (dirEquals(dir, Up)) return { x: centerX, y: baseCoord.y }
    if (dirEquals(dir, Down)) return { x: centerX, y: baseCoord.y + height - 1 }
    if (dirEquals(dir, Left)) return { x: baseCoord.x, y: centerY }
    if (dirEquals(dir, Right)) return { x: baseCoord.x + width - 1, y: centerY }
    // All diagonals and middle point to center
    return { x: centerX, y: centerY }
  },
}

/**
 * State end pseudo-state metrics — a compact box that draw.ts paints with a
 * double border, distinguishing the UML final state from the start state.
 */
export const stateEndRenderer: ShapeRenderer = {
  getDimensions(_label: string, _options: ShapeRenderOptions): ShapeDimensions {
    // End state is a 5x3 double-bordered box with centered symbol
    const width = 5
    const height = 3

    return {
      width,
      height,
      labelArea: { x: 2, y: 1, width: 1, height: 1 },
      gridColumns: [1, 3, 1],
      gridRows: [1, 1, 1],
    }
  },

  getAttachmentPoint(
    dir: Direction,
    dimensions: ShapeDimensions,
    baseCoord: DrawingCoord
  ): DrawingCoord {
    const { width, height } = dimensions
    const centerX = baseCoord.x + Math.floor(width / 2)
    const centerY = baseCoord.y + Math.floor(height / 2)

    if (dirEquals(dir, Up)) return { x: centerX, y: baseCoord.y }
    if (dirEquals(dir, Down)) return { x: centerX, y: baseCoord.y + height - 1 }
    if (dirEquals(dir, Left)) return { x: baseCoord.x, y: centerY }
    if (dirEquals(dir, Right)) return { x: baseCoord.x + width - 1, y: centerY }
    // All diagonals and middle point to center
    return { x: centerX, y: centerY }
  },
}
