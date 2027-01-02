import { createPaintOccurrenceRecorder, retainTurnedPaintOutline, writtenName, type PaintInspectionHeader, type ScenePaintGeometry } from '../../scene/inspection.ts'
import type { SceneOwner } from '../../scene/ir.ts'
import type { Mark } from './graph-document.ts'

const IDENTITY = [1, 0, 0, 1, 0, 0] as const

/** Append straight from a written mark into the shared collector. Keep a
 * sibling group's ancestor array intact so the checker batches the same
 * queries, but never retain the parent mark or its SVG through the owner. */
export function createReadPaintRecorder(header: PaintInspectionHeader) {
  const recorder = createPaintOccurrenceRecorder(header)
  return {
    read(node: Mark, key: string, ancestors: readonly SceneOwner[], measured: boolean): void {
      const owner = node.owner ?? ancestors.at(-1) ?? node.identity ?? node
      const source = node.reads, matrix = node.matrix ?? IDENTITY
      if (!source) throw new TypeError(`Mark "${node.id}" was written without its paint record`)
      const primitive: ScenePaintGeometry = {
        key, id: node.id, ...writtenName(node), role: node.role, kind: node.kind, owner: { id: owner.id, role: owner.role }, ancestors,
        coverage: node.hidden ? 'non-painting' : measured ? 'measured' : 'unmeasured',
        bounds: measured ? node.bounds : undefined,
        reason: !node.hidden && !measured ? 'missing-paint-geometry' : undefined,
        text: node.kind === 'text' ? { measurement: 'prepared' } : undefined, order: recorder.primitives.length,
      }
      if (measured && (matrix[1] !== 0 || matrix[2] !== 0) && (source.kind === 'text' || source.kind === 'shape') && source.paint.vectorEffect !== 'non-scaling-stroke' && node.ownBounds) retainTurnedPaintOutline(primitive, matrix, node.ownBounds)
      recorder.retain(primitive, { reads: source, matrix, untransformed: !node.matrix }, () => node.kind === 'text' && !node.hidden ? 'prepared' : undefined)
    },
    finish: recorder.finish,
  }
}
