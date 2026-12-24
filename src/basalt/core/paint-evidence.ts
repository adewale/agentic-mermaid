import type { GeometryView, PixelGeometryUnit, PrimitiveRef } from './geometry.ts'

/** The writer owns a closed union of typed operations extending this envelope.
 * No raw SVG strings or arbitrary attribute bags are a paint operation. Keep
 * operation payloads in the writer, rather than inventing a second Scene IR
 * before an actual producer needs them. A primitive is an owned occurrence;
 * text, shape and marker details do not change its authored identity.
 */
export interface PaintOperation {
  readonly owner: number
  readonly primitive: PrimitiveRef
}

export interface PaintList<Unit extends PixelGeometryUnit, Operation extends PaintOperation> {
  /** Exact geometry revision these ordered operations consume. */
  readonly geometry: GeometryView<Unit>
  readonly operations: readonly Operation[]
}

/** Exact values as emitted, retained by the writer for independent checking.
 * Geometry here is detached from mutable placement storage; declarations or
 * producer certificates cannot stand in for this observation of owned ink.
 */
export interface WrittenPaint<Unit extends PixelGeometryUnit, Operation extends PaintOperation> {
  readonly geometry: GeometryView<Unit>
  readonly operations: readonly Operation[]
}
