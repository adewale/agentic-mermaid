// ============================================================================
// Rectangle shape metrics — the box every corner-cued shape shares
// ============================================================================
//
// Box size and edge attachment shared by all rectangular shapes. Their
// identity is the corner cue in corners.ts, painted by draw.ts.

import type { DrawingCoord, Direction } from '../types.ts'
import { Up, Down, Left, Right, UpperLeft, UpperRight, LowerLeft, LowerRight, Middle } from '../types.ts'
import { splitLines } from '../multiline-utils.ts'
import { visualWidth } from '../width.ts'
import type { ShapeRenderer, ShapeDimensions, ShapeRenderOptions } from './types.ts'
import { dirEquals } from '../edge-routing.ts'

// ============================================================================
// Shared dimension calculation
// ============================================================================

/**
 * Calculate standard box dimensions for any rectangular shape.
 * Used by rectangle, circle, diamond, hexagon, etc.
 */
export function getBoxDimensions(label: string, options: ShapeRenderOptions): ShapeDimensions {
  const lines = splitLines(label)
  const maxLineWidth = Math.max(...lines.map(l => visualWidth(l)), 0)
  const lineCount = lines.length

  // Width: 2*padding + maxLineWidth + 2 border chars
  const innerWidth = 2 * options.padding + maxLineWidth
  const width = innerWidth + 2

  // Height: lineCount + 2*padding + 2 border chars
  // Ensure innerHeight is odd for symmetric vertical centering
  const rawInnerHeight = lineCount + 2 * options.padding
  const innerHeight = rawInnerHeight % 2 === 0 ? rawInnerHeight + 1 : rawInnerHeight
  const height = innerHeight + 2

  return {
    width,
    height,
    labelArea: {
      x: 1 + options.padding,
      y: 1 + options.padding,
      width: maxLineWidth,
      height: lineCount,
    },
    // Grid layout: [border=1, content, border=1]
    gridColumns: [1, innerWidth, 1],
    gridRows: [1, innerHeight, 1],
  }
}

// ============================================================================
// Shared attachment point calculation
// ============================================================================

/**
 * Calculate edge attachment point for rectangular shapes.
 * All box-based shapes use the same attachment logic.
 */
export function getBoxAttachmentPoint(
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
  if (dirEquals(dir, UpperLeft)) return { x: baseCoord.x, y: baseCoord.y }
  if (dirEquals(dir, UpperRight)) return { x: baseCoord.x + width - 1, y: baseCoord.y }
  if (dirEquals(dir, LowerLeft)) return { x: baseCoord.x, y: baseCoord.y + height - 1 }
  if (dirEquals(dir, LowerRight)) return { x: baseCoord.x + width - 1, y: baseCoord.y + height - 1 }
  // Middle
  return { x: centerX, y: centerY }
}

// ============================================================================
// Rectangle renderer
// ============================================================================

/**
 * Box metrics: the default for rectangle and every corner-cued shape.
 *   ┌─────────┐
 *   │  Label  │
 *   └─────────┘
 */
export const rectangleRenderer: ShapeRenderer = {
  getDimensions: getBoxDimensions,
  getAttachmentPoint: getBoxAttachmentPoint,
}
