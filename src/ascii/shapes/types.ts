// ============================================================================
// Shape metric types — layout size and edge attachment per terminal node shape
// ============================================================================

import type { DrawingCoord, Direction, AsciiNodeShape } from '../types.ts'

/**
 * Dimensions calculated for a shape, used by layout and rendering.
 */
export interface ShapeDimensions {
  /** Total width in characters including borders */
  width: number
  /** Total height in characters including borders */
  height: number
  /** Label area bounds (where text can be placed) */
  labelArea: {
    x: number
    y: number
    width: number
    height: number
  }
  /** Grid column widths for the 3-column layout [left, center, right] */
  gridColumns: [number, number, number]
  /** Grid row heights for the 3-row layout [top, middle, bottom] */
  gridRows: [number, number, number]
}

/**
 * Options passed to shape metrics.
 */
export interface ShapeRenderOptions {
  /** Use ASCII chars (+,-,|) vs Unicode box-drawing (┌,─,│) */
  useAscii: boolean
  /** Padding inside the shape */
  padding: number
}

/**
 * Layout metrics for one terminal node shape. Painting is not here: the
 * flowchart painter (draw.ts) draws every node in its grid-allocated box with
 * the shape's cue from corners.ts, so a shape's appearance has one owner.
 */
export interface ShapeRenderer {
  /**
   * Calculate dimensions for this shape given a label.
   * Used during layout to determine node size.
   */
  getDimensions(label: string, options: ShapeRenderOptions): ShapeDimensions

  /**
   * Get the edge attachment point for a given direction.
   * Used by edge routing to determine where edges connect.
   */
  getAttachmentPoint(
    dir: Direction,
    dimensions: ShapeDimensions,
    baseCoord: DrawingCoord
  ): DrawingCoord
}

/**
 * Registry of shape metrics keyed by shape type.
 */
export type ShapeRegistry = Map<AsciiNodeShape, ShapeRenderer>
