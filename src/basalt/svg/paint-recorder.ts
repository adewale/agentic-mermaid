import { createPaintOccurrenceRecorder, retainTurnedPaintOutline, type PaintInspectionHeader, type ScenePaintGeometry } from '../../scene/inspection.ts'
import type { AffineMatrix } from '../../scene/transforms.ts'
import type { SceneOwner } from '../../scene/ir.ts'
import type { Mark } from './graph-document.ts'

/** Append actual written scalar/command occurrences without constructing
 * legacy leaf readers. The shared collector owns evidence, order and coverage. */
export function createReadPaintRecorder(header: PaintInspectionHeader) {
  const recorder = createPaintOccurrenceRecorder(header)
  return {
    read(key: string, mark: Mark, subject: SceneOwner, ancestors: readonly SceneOwner[], measured: boolean, matrix: AffineMatrix): void {
      const { id, role, kind, reads } = mark
      const owner = { id: subject.id, role: subject.role }
      const order = recorder.primitives.length
      const primitive: { -readonly [K in keyof ScenePaintGeometry]: ScenePaintGeometry[K] } = { order, key, id, role, kind, owner, ancestors,
        coverage: mark.hidden ? 'non-painting' : measured ? 'measured' : 'unmeasured' }
      if (measured) primitive.bounds = mark.bounds
      else if (!mark.hidden) primitive.reason = 'missing-paint-geometry'
      if (kind === 'text') primitive.text = { measurement: 'prepared' }
      if (measured && (matrix[1] !== 0 || matrix[2] !== 0) && (reads.kind === 'text' || reads.kind === 'shape') && reads.paint.vectorEffect !== 'non-scaling-stroke' && mark.ownBounds) retainTurnedPaintOutline(primitive, matrix, mark.ownBounds)
      recorder.retain(primitive, { reads, matrix, untransformed: !mark.matrix }, () => kind === 'text' && !mark.hidden ? 'prepared' : undefined)
    },
    finish: recorder.finish,
  }
}
