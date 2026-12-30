import type { IdentityTable } from './tables.ts'
import type { Rectangle } from '../../shared/rectangle.ts'

/** Internal Basalt storage contracts. No conversion or snapping happens here. */
export type GeometryUnit = 'layout-grid' | 'raw-pixel' | 'cell'
export type PixelGeometryUnit = Exclude<GeometryUnit, 'cell'>

/** Coordinates use Float64 arrays without narrowing or quantization. A table's
 * length is its allocated row count; array length is storage capacity. Hold the
 * table across appends and read its current column after growth.
 * A layout-grid unit is 1/128 px; a cell unit is one terminal column/row.
 */
export type NumericColumn = Float64Array

export type BoxRole = 'node' | 'group' | 'label' | 'marker' | 'region'
/** Curve controls locate off-curve construction data, not painted route ink. */
export type PointRole = 'route' | 'port' | 'text-anchor'
export type PrimitiveRef =
  | { kind: 'box'; index: number }
  | { kind: 'point'; index: number }
  | { kind: 'path'; index: number }
  | { kind: 'ellipse'; index: number }

/** Stable table objects, with allocated rows [0, length). Appending may replace
 * typed-array columns when capacity grows. Rollback truncates logical length;
 * spare capacity and retired points are not allocated/current primitives.
 */
export interface BoxColumns {
  length: number
  owner: NumericColumn
  role: BoxRole[]
  x: NumericColumn
  y: NumericColumn
  width: NumericColumn
  height: NumericColumn
  /** Retain the producer's opposite edges, as Rectangle does. Re-adding raw
   * pixel width/height can change a face by floating-point roundoff.
   */
  right: NumericColumn
  bottom: NumericColumn
}

/** Exact producer centers/radii. Bounds are a derived broadphase envelope,
 * never a source from which an emitter may reconstruct these operands. */
export interface EllipseColumns {
  length: number
  owner: NumericColumn
  cx: NumericColumn
  cy: NumericColumn
  rx: NumericColumn
  ry: NumericColumn
}
export interface EllipseInput {
  owner: number
  cx: number
  cy: number
  rx: number
  ry: number
}

export interface PointColumns {
  length: number
  owner: NumericColumn
  role: PointRole[]
  /** 1 for current points, 0 for retired route slots. Retired coordinates are
   * retained for stable references and rollback, never spatial-query results.
   */
  active: NumericColumn
  x: NumericColumn
  y: NumericColumn
}

export interface PathColumns {
  length: number
  owner: NumericColumn
  /** Contiguous ranges into points; no implicit closing segment. */
  pointStart: NumericColumn
  pointCount: NumericColumn
}

export interface GeometryView<Unit extends GeometryUnit> {
  /** Per-slab identity, retained by explicit output snapshots. */
  identity: symbol
  unit: Unit
  /** Monotonically increases on every effective mutation, including rollback.
   * Consumers must not reuse evidence for another revision.
   */
  revision: number
  /** Increases on every effective box mutation, including rollback, and on no
   * other. A value derived from boxes alone holds while it is unchanged. */
  boxRevision: number
  boxes: BoxColumns
  points: PointColumns
  paths: PathColumns
  ellipses: EllipseColumns
}

/** Construct bounds with rectangleFromSize/rectangleFromEdges so the pair the
 * producer already owns is preserved. Do not assert x + width === right on
 * raw pixels: a valid rectangleFromEdges result need not round-trip that sum.
 */
export interface BoxInput extends Rectangle {
  owner: number
  role: BoxRole
}

export interface PointInput {
  owner: number
  role: PointRole
  x: number
  y: number
}

export interface PathInput {
  owner: number
  pointStart: number
  pointCount: number
}

/** Nested write-log position. Algorithm callers close checkpoints in LIFO order. */
export interface GeometryCheckpoint { start: number; revision: number; parent: GeometryCheckpoint | undefined }

/** Owned mutable storage. Admission supplies valid units, owners and geometry;
 * writes preserve exact operands and record only the undo needed by active passes.
 */
export interface GeometrySlab<Unit extends GeometryUnit> extends GeometryView<Unit> {
  /** One derived index, told of every path write. */
  spatialIndex?: SpatialIndex
  identities: IdentityTable
  appendBox(input: BoxInput): number
  setBox(index: number, input: BoxInput): void
  appendEllipse(input: EllipseInput): number
  setEllipse(index: number, input: EllipseInput): void
  appendPoint(input: PointInput): number
  /** Move a point no path uses. A route's vertices are replaced as a whole
   * by replacePathPoints, which renews its indexed bounds. */
  setPoint(index: number, input: PointInput): void
  appendPath(input: PathInput): number
  setPath(index: number, input: PathInput): void
  /** Replace an exclusively owned route, preserving its path row. Changed-size
   * ranges retire former route slots without moving port/text references.
   */
  replacePathPoints(index: number, owner: number, points: readonly Readonly<{ x: number; y: number }>[]): void
  /** Detached copies of active storage; future slab writes cannot change them. */
  snapshot(): GeometryView<Unit>
  /** Metadata changes share the geometry write log. No entry outside a pass. */
  recordUndo(undo: () => void): void
  currentCheckpoint: GeometryCheckpoint | undefined
  /** Checkpoints are nested and closed in LIFO order: a commit or rollback
   * of any checkpoint but the innermost open one throws, changing nothing. */
  checkpoint(): GeometryCheckpoint
  commit(checkpoint: GeometryCheckpoint): void
  rollback(checkpoint: GeometryCheckpoint): void
}

/** Ordered lookup of a slab's boxes and paths by bounds, a broad phase and
 * never a shape intersection. A hit shares at least an edge with the band;
 * callers keep their exact opposite edges, like stored boxes. Hits come in row
 * order. An empty path has no bounds. The slab reports each path write; box
 * columns are read in place.
 */
export interface SpatialIndex {
  /** A path row was appended, changed or undone. */
  pathChanged(index: number): void
  /** Whether x + width and y + height give the stored opposite edges for every
   * box of this role; otherwise a lane broad phase falls back to the roster. */
  boxesRoundTrip(role: BoxRole): boolean
  /** Empty current paths have no query bounds, but remain lane peers. */
  emptyPaths(): Iterable<number>
  boxesTouching(band: Rectangle, role?: BoxRole): number[]
  pathsTouching(band: Rectangle): number[]
}
