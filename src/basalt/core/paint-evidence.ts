import type { TerminalLayoutCertification } from '../../ascii/terminal-certification.ts'
import type { LayoutCertificationReceipt } from '../../layout/certification.ts'
import type { UncertifiedLayoutReceipt } from '../../layout/uncertified-layout.ts'
import type { PaintLayoutCertification } from '../../scene/paint-certification.ts'
import type { LayoutRouteCertificate } from '../../types.ts'
import type { GeometryUnit, GeometryView, PixelGeometryUnit, PrimitiveRef } from './geometry.ts'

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

export interface PrimitiveEvidence<Value> {
  readonly primitive: PrimitiveRef
  readonly value: Value
}

/** Claims and observations remain distinct from certification verdicts. Reuse
 * the current receipts, including their coverage, limitations and budgets;
 * never collapse three checks or infer passed from an absent receipt.
 */
export type PixelCertificationEvidence =
  | Readonly<{ kind: 'layout'; receipt: LayoutCertificationReceipt | UncertifiedLayoutReceipt }>
  | Readonly<{ kind: 'paint'; receipt: PaintLayoutCertification }>
export type CertificationEvidence<Unit extends GeometryUnit> = Unit extends 'cell'
  ? Readonly<{ kind: 'terminal'; receipt: TerminalLayoutCertification }>
  : PixelCertificationEvidence

/** Bound at construction to ONE immutable geometry revision, never updated in
 * place as the slab changes. All appended records concern that exact revision;
 * observing a newer slab requires a new table. Appending against stale live
 * geometry is an error. Consumers compare the bound revision and slab identity
 * before reusing evidence, even if a rollback restored equal numeric values.
 */
export interface EvidenceTable<Unit extends GeometryUnit, Witness> {
  readonly geometry: GeometryView<Unit>
  readonly certificates: readonly PrimitiveEvidence<LayoutRouteCertificate>[]
  readonly witnesses: readonly PrimitiveEvidence<Witness>[]
  readonly certifications: readonly CertificationEvidence<Unit>[]
  appendCertificate(entry: PrimitiveEvidence<LayoutRouteCertificate>): void
  appendWitness(entry: PrimitiveEvidence<Witness>): void
  appendCertification(entry: CertificationEvidence<Unit>): void
}
