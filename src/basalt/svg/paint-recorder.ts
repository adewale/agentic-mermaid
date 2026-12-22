import { createPaintOccurrenceRecorder, retainTurnedPaintOutline, type PaintInspectionHeader, type ScenePaintGeometry, type DirectPaintReadSource } from '../../scene/inspection.ts'
import type { AffineMatrix } from '../../scene/transforms.ts'
import type { Rectangle } from '../../shared/rectangle.ts'

/** Append actual written scalar/command occurrences without constructing
 * legacy leaf readers. The shared collector owns evidence, order and coverage. */
export function createReadPaintRecorder(header: PaintInspectionHeader) {
  const recorder = createPaintOccurrenceRecorder(header)
  return {
    read(occurrence: Omit<ScenePaintGeometry, 'order'>, source: DirectPaintReadSource, matrix: AffineMatrix, untransformed: boolean, ownBounds?: () => Rectangle | undefined): ScenePaintGeometry {
      const primitive = Object.freeze({ ...occurrence, order: recorder.primitives.length })
      if (occurrence.coverage === 'measured' && (matrix[1] !== 0 || matrix[2] !== 0) && (source.kind === 'text' || source.kind === 'shape') && source.paint.vectorEffect !== 'non-scaling-stroke' && ownBounds) retainTurnedPaintOutline(primitive, matrix, ownBounds())
      return recorder.retain(primitive, { reads: source, matrix, untransformed }, () => occurrence.kind === 'text' && occurrence.coverage !== 'non-painting' ? occurrence.text?.measurement === 'prepared' ? 'prepared' : 'fallback' : undefined)
    },
    finish: recorder.finish,
  }
}
