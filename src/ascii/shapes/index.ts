// ============================================================================
// Shape registry — terminal layout metrics per node shape
// ============================================================================
//
// A shape here owns its box size and edge attachment. Its appearance is the
// cue in corners.ts, which draw.ts paints in the grid-allocated box; there is
// no second, per-shape painter for the cue to disagree with.

import type { AsciiNode, AsciiNodeShape, DrawingCoord, Direction } from '../types.ts'
import type { ShapeRenderer, ShapeDimensions, ShapeRenderOptions, ShapeRegistry } from './types.ts'

import { SEMANTIC_SHAPE_CUES, terminalNodeBandInsets } from './corners.ts'
import { getBoxDimensions, rectangleRenderer } from './rectangle.ts'
import { stateStartRenderer, stateEndRenderer } from './state.ts'
import { stadiumRenderer } from './stadium.ts'
import { subroutineRenderer, cylinderRenderer } from './special.ts'

// Re-export types
export type { ShapeRenderer, ShapeDimensions, ShapeRenderOptions, ShapeRegistry }

/**
 * Global shape registry — maps shape types to their layout metrics.
 * Rectangle is the default fallback for unregistered shapes.
 */
export const shapeRegistry: ShapeRegistry = new Map<AsciiNodeShape, ShapeRenderer>([
  // Core shapes
  ['rectangle', rectangleRenderer],
  ['service', rectangleRenderer],
  ['rounded', rectangleRenderer],
  ['diamond', rectangleRenderer],
  ['stadium', stadiumRenderer],
  ['circle', rectangleRenderer],
  ['ellipse', rectangleRenderer],

  // Batch 1 additions
  ['subroutine', subroutineRenderer],
  ['doublecircle', rectangleRenderer],
  ['hexagon', rectangleRenderer],

  // Batch 2 additions
  ['cylinder', cylinderRenderer],
  ['asymmetric', rectangleRenderer],
  ['trapezoid', rectangleRenderer],
  ['trapezoid-alt', rectangleRenderer],
  ['lean-r', rectangleRenderer],
  ['lean-l', rectangleRenderer],

  // State diagram pseudo-states
  ['state-start', stateStartRenderer],
  ['state-end', stateEndRenderer],
  // Batch 4 state pseudostates: bars draw as compact boxes, choice reuses the
  // diamond cue, history the circle cue (label 'H'/'H*').
  ['state-fork', rectangleRenderer],
  ['state-join', rectangleRenderer],
  ['state-choice', rectangleRenderer],
  ['state-history', rectangleRenderer],
  ['state-note', rectangleRenderer],
])

/**
 * Get the metrics for a shape type, falling back to rectangle.
 */
export function getShapeRenderer(shape: AsciiNodeShape): ShapeRenderer {
  return shapeRegistry.get(shape) ?? rectangleRenderer
}

/**
 * Get dimensions for a shape given a label.
 * Used during layout to determine node size.
 */
export function getShapeDimensions(
  shape: AsciiNodeShape,
  label: string,
  options: ShapeRenderOptions
): ShapeDimensions {
  const renderer = getShapeRenderer(shape)
  return renderer.getDimensions(label, options)
}

/**
 * Dimensions of a node's terminal cue (terminalShapeCue): its geometry's own
 * metrics, or for a v11 shape's cue the box plus the rows and column its
 * bands keep (terminalNodeBandInsets: a row at both ends for a band at
 * either). The top row belongs to the top grid row and the bottom row to the
 * middle row, as the database's rims do (special.ts).
 */
export function getNodeDimensions(
  node: Pick<AsciiNode, 'shape' | 'semanticShape'>,
  label: string,
  options: ShapeRenderOptions
): ShapeDimensions {
  if (node.semanticShape === undefined || !SEMANTIC_SHAPE_CUES[node.semanticShape]) return getShapeDimensions(node.shape, label, options)
  const box = getBoxDimensions(label, options)
  const { top, bottom, left } = terminalNodeBandInsets(SEMANTIC_SHAPE_CUES[node.semanticShape]!)
  return {
    width: box.width + left,
    height: box.height + top + bottom,
    labelArea: { ...box.labelArea, x: box.labelArea.x + left, y: box.labelArea.y + top },
    gridColumns: [box.gridColumns[0] + left, box.gridColumns[1], box.gridColumns[2]],
    gridRows: [box.gridRows[0] + top, box.gridRows[1] + bottom, box.gridRows[2]],
  }
}

/**
 * Get edge attachment point for a shape.
 */
export function getShapeAttachmentPoint(
  shape: AsciiNodeShape,
  dir: Direction,
  dimensions: ShapeDimensions,
  baseCoord: DrawingCoord
): DrawingCoord {
  const renderer = getShapeRenderer(shape)
  return renderer.getAttachmentPoint(dir, dimensions, baseCoord)
}
