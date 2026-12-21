import type { Rectangle } from '../../shared/rectangle.ts'

/** Internal Basalt storage contracts. No conversion or snapping happens here. */
export type GeometryUnit = 'layout-grid' | 'raw-pixel' | 'cell'
export type PixelGeometryUnit = Exclude<GeometryUnit, 'cell'>

/** Read-only indexed access, deliberately without typed-array mutation methods.
 * Implementations use Float64Array for coordinates: Int32 would narrow today's
 * admitted geometry. Values must be finite, in the declared unit. Grid and
 * cell values must additionally be safe integers.
 * A layout-grid unit is 1/128 px; a cell unit is one terminal column/row.
 * Existing non-grid coordinates retain exact pixel values in raw-pixel slabs;
 * they must never be rounded to fit a grid slab. Prepared-text metrics and
 * transforms are not quantized by storing a placed occurrence's geometry.
 */
export interface NumericColumn {
  readonly length: number
  readonly [index: number]: number
}

export type BoxRole = 'node' | 'group' | 'label' | 'marker' | 'region'
/** Curve controls locate off-curve construction data, not painted route ink. */
export type PointRole = 'route' | 'curve-control' | 'shape-vertex' | 'port' | 'text-anchor'
export type PrimitiveRef =
  | Readonly<{ kind: 'box'; index: number }>
  | Readonly<{ kind: 'point'; index: number }>
  | Readonly<{ kind: 'path'; index: number }>
  | Readonly<{ kind: 'ellipse'; index: number }>

/** Half-open allocated ranges [0, length), with no spare capacity exposed.
 * Owners are dense indices into the request's IdentityTable. Every column in a
 * table has the same length. Existing rows keep their indices; rollback
 * invalidates references to rows appended after its checkpoint.
 */
export interface BoxColumns {
  readonly owner: NumericColumn
  readonly role: readonly BoxRole[]
  readonly x: NumericColumn
  readonly y: NumericColumn
  readonly width: NumericColumn
  readonly height: NumericColumn
  /** Retain the producer's opposite edges, as Rectangle does. Re-adding raw
   * pixel width/height can change a face by floating-point roundoff.
   */
  readonly right: NumericColumn
  readonly bottom: NumericColumn
}

/** Exact producer centers/radii. Bounds are a derived broadphase envelope,
 * never a source from which an emitter may reconstruct these operands. */
export interface EllipseColumns {
  readonly owner: NumericColumn
  readonly cx: NumericColumn
  readonly cy: NumericColumn
  readonly rx: NumericColumn
  readonly ry: NumericColumn
}
export interface EllipseInput {
  readonly owner: number
  readonly cx: number
  readonly cy: number
  readonly rx: number
  readonly ry: number
}

export interface PointColumns {
  readonly owner: NumericColumn
  readonly role: readonly PointRole[]
  /** 1 for current points, 0 for retired route slots. Retired coordinates are
   * retained for stable references and rollback, never spatial-query results.
   */
  readonly active: NumericColumn
  readonly x: NumericColumn
  readonly y: NumericColumn
}

export interface PathColumns {
  readonly owner: NumericColumn
  /** Contiguous ranges into points; no implicit closing segment. */
  readonly pointStart: NumericColumn
  readonly pointCount: NumericColumn
}

export interface GeometryView<Unit extends GeometryUnit> {
  /** Unique per slab, shared by its detached snapshots. Never serialized. */
  readonly identity: symbol
  readonly unit: Unit
  /** Monotonically increases on every effective mutation, including rollback.
   * Consumers must not reuse a spatial query or evidence for another revision.
   */
  readonly revision: number
  readonly boxes: BoxColumns
  readonly points: PointColumns
  readonly paths: PathColumns
  readonly ellipses: EllipseColumns
}

/** Construct bounds with rectangleFromSize/rectangleFromEdges so the pair the
 * producer already owns is preserved. Do not assert x + width === right on
 * raw pixels: a valid rectangleFromEdges result need not round-trip that sum.
 */
export interface BoxInput extends Rectangle {
  readonly owner: number
  readonly role: BoxRole
}

export interface PointInput {
  readonly owner: number
  readonly role: PointRole
  readonly x: number
  readonly y: number
}

export interface PathInput {
  readonly owner: number
  readonly pointStart: number
  readonly pointCount: number
}

declare const checkpoint: unique symbol
/** Opaque, slab-owned, single-use write-log position. */
export interface GeometryCheckpoint { readonly [checkpoint]: true }

/** All writes validate before mutation. A failed write changes neither values
 * nor revision. Dimensions/range counts are nonnegative, opposite edges are
 * ordered, and references must exist. All six box fields are retained as given.
 * Every changed column and appended row participates in the write log.
 */
export interface GeometrySlab<Unit extends GeometryUnit> extends GeometryView<Unit> {
  appendBox(input: BoxInput): number
  setBox(index: number, input: BoxInput): void
  appendEllipse(input: EllipseInput): number
  setEllipse(index: number, input: EllipseInput): void
  appendPoint(input: PointInput): number
  setPoint(index: number, input: PointInput): void
  appendPath(input: PathInput): number
  setPath(index: number, input: PathInput): void
  /** Atomically replace an exclusively owned route's points, preserving its
   * path row. Existing port/text/box references do not move. Changed-size
   * ranges retire their former slots; shared or foreign ranges refuse.
   * Inputs and ownership validate before any geometry/revision change.
   */
  replacePathPoints(index: number, owner: number, points: readonly Readonly<{ x: number; y: number }>[]): void
  /** Detached copies of active storage; future slab writes cannot change them. */
  snapshot(): GeometryView<Unit>
  /** Checkpoints are nested, closed in LIFO order, and cannot cross slabs. */
  checkpoint(): GeometryCheckpoint
  commit(checkpoint: GeometryCheckpoint): void
  rollback(checkpoint: GeometryCheckpoint): void
}

export type QueryBand = Rectangle

/** Uniform-grid candidate lookup, not a shape-intersection or certification
 * verdict. Results match brute-force primitive bounds, in box/point/path/ellipse then
 * row order. Path bounds enclose all its points; empty paths have no bounds.
 * Interior overlap uses rectanglesOverlap's predicate, including its treatment
 * of zero-size bounds inside a nonempty band. Touching also includes shared
 * edges; queries retain their caller's exact opposite edges like stored boxes.
 */
export interface SpatialIndex<Unit extends GeometryUnit> {
  readonly unit: Unit
  readonly revision: number
  /** Synchronize from this index's slab before querying. Never return stale hits. */
  synchronize(): void
  query(band: QueryBand, contact: 'interior' | 'touching'): readonly PrimitiveRef[]
}
