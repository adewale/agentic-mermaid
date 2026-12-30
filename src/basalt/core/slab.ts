import type { BoxColumns, BoxInput, BoxRole, EllipseColumns, EllipseInput, GeometryCheckpoint, GeometrySlab, GeometryUnit, GeometryView, PathColumns, PointColumns, PointInput, PointRole } from './geometry.ts'
import type { IdentityTable } from './tables.ts'
import { BasaltInvariantError } from '../invariant-error.ts'

type ColumnKey = Exclude<keyof BoxColumns | keyof PointColumns | keyof PathColumns | keyof EllipseColumns, 'length' | 'role'>

type ColumnTable<Key extends ColumnKey> = { length: number } & Record<Key, Float64Array>

// Columns start on one shared empty array and get storage at their first row:
// a render writes several slabs, and most leave some primitive kinds empty.
// Nothing writes past `length`, so the shared array is only ever read.
const EMPTY = new Float64Array(0)

class Columns<Key extends ColumnKey> {
  readonly view: ColumnTable<Key>
  readonly keys: readonly Key[]
  constructor(keys: readonly Key[]) {
    this.keys = keys
    this.view = { length: 0 } as ColumnTable<Key>
    const arrays: Record<Key, Float64Array> = this.view
    for (const key of keys) arrays[key] = EMPTY
  }
  get length(): number { return this.view.length }
  read(index: number): Record<Key, number> {
    const row = {} as Record<Key, number>
    for (const key of this.keys) row[key] = this.view[key][index]!
    return row
  }
  same(index: number, row: Record<Key, number>): boolean {
    for (const key of this.keys) if (!Object.is(this.view[key][index], row[key])) return false
    return true
  }
  write(index: number, row: Record<Key, number>): void {
    for (const key of this.keys) this.view[key][index] = row[key]
  }
  /** Take the next row, growing the columns; its caller writes every column. */
  take(): number {
    const index = this.view.length
    if (index === this.view[this.keys[0]!].length) {
      const arrays: Record<Key, Float64Array> = this.view
      for (const key of this.keys) {
        const grown = new Float64Array(Math.max(16, index * 2))
        grown.set(arrays[key]); arrays[key] = grown
      }
    }
    this.view.length++
    return index
  }
  truncate(length: number): void { this.view.length = length }
  snapshot(): ColumnTable<Key> {
    const output = { length: this.length } as ColumnTable<Key>
    const arrays: Record<Key, Float64Array> = output
    for (const key of this.keys) arrays[key] = this.view[key].slice(0, this.length)
    return output
  }
}

/** Request-owned mutable columns. Only active algorithm checkpoints retain undo. */
export function createGeometrySlab<Unit extends GeometryUnit>(unit: Unit, identities: IdentityTable): GeometrySlab<Unit> {
  const identity = Symbol('geometry slab')
  const boxes = new Columns(['owner', 'x', 'y', 'width', 'height', 'right', 'bottom'] as const)
  const points = new Columns(['owner', 'x', 'y', 'active'] as const)
  const paths = new Columns(['owner', 'pointStart', 'pointCount'] as const)
  const ellipses = new Columns(['owner', 'cx', 'cy', 'rx', 'ry'] as const)
  const boxRoles: BoxRole[] = [], pointRoles: PointRole[] = []
  const boxView: BoxColumns = Object.assign(boxes.view, { role: boxRoles })
  const pointView: PointColumns = Object.assign(points.view, { role: pointRoles })
  const journal: Array<() => void> = []
  let current: GeometryCheckpoint | undefined
  const recordUndo = (undo: () => void): void => { if (current) journal.push(undo) }
  // Checkpoints close innermost first; closing another would leave the
  // journal and the open checkpoint describing different frames.
  const closing = (token: GeometryCheckpoint, verb: string): void => {
    if (token !== current) throw new BasaltInvariantError(`Geometry slab ${verb} of a checkpoint that is not the innermost open one`)
  }
  const point = (input: PointInput) => ({ owner: input.owner, x: input.x, y: input.y, active: 1 })
  const takePoint = (owner: number, role: PointRole, x: number, y: number): number => {
    const at = points.take(), { view } = points
    view.owner[at] = owner; view.x[at] = x; view.y[at] = y; view.active[at] = 1
    pointRoles.push(role)
    return at
  }
  const slab: GeometrySlab<Unit> = {
    identity, identities, unit, revision: 0, boxRevision: 0,
    boxes: boxView, points: pointView, paths: paths.view, ellipses: ellipses.view,
    get currentCheckpoint() { return current },
    recordUndo,
    appendBox(input) {
      const prior = boxes.take(), { view } = boxes
      view.owner[prior] = input.owner; view.x[prior] = input.x; view.y[prior] = input.y; view.width[prior] = input.width; view.height[prior] = input.height; view.right[prior] = input.right; view.bottom[prior] = input.bottom
      boxRoles.push(input.role)
      if (current) recordUndo(() => { boxes.truncate(prior); boxRoles.length = prior; slab.boxRevision++ })
      slab.revision++; slab.boxRevision++
      return prior
    },
    setBox(at, input) {
      if (boxes.same(at, input) && boxRoles[at] === input.role) return
      if (current) {
        const old = boxes.read(at), role = boxRoles[at]!
        recordUndo(() => { boxes.write(at, old); boxRoles[at] = role; slab.boxRevision++ })
      }
      boxes.write(at, input); boxRoles[at] = input.role
      slab.revision++; slab.boxRevision++
    },
    appendEllipse(input) {
      const prior = ellipses.take()
      ellipses.write(prior, input)
      if (current) recordUndo(() => { ellipses.truncate(prior) }); slab.revision++
      return prior
    },
    setEllipse(at, input) {
      if (ellipses.same(at, input)) return
      if (current) { const old = ellipses.read(at); recordUndo(() => { ellipses.write(at, old) }) }
      ellipses.write(at, input); slab.revision++
    },
    appendPoint(input) {
      const prior = takePoint(input.owner, input.role, input.x, input.y)
      if (current) recordUndo(() => { points.truncate(prior); pointRoles.length = prior }); slab.revision++
      return prior
    },
    setPoint(at, input) {
      const row = point(input)
      if (points.same(at, row) && pointRoles[at] === input.role) return
      if (current) {
        const old = points.read(at), role = pointRoles[at]!
        recordUndo(() => { points.write(at, old); pointRoles[at] = role })
      }
      points.write(at, row); pointRoles[at] = input.role; slab.revision++
    },
    appendPath(input) {
      const prior = paths.take(), { view } = paths
      view.owner[prior] = input.owner; view.pointStart[prior] = input.pointStart; view.pointCount[prior] = input.pointCount
      if (current) recordUndo(() => { paths.truncate(prior); slab.spatialIndex?.pathChanged(prior) }); slab.revision++; slab.spatialIndex?.pathChanged(prior)
      return prior
    },
    setPath(at, input) {
      if (paths.same(at, input)) return
      if (current) { const old = paths.read(at); recordUndo(() => { paths.write(at, old); slab.spatialIndex?.pathChanged(at) }) }
      paths.write(at, input); slab.revision++; slab.spatialIndex?.pathChanged(at)
    },
    replacePathPoints(at, owner, values) {
      const start = paths.view.pointStart[at]!, oldCount = paths.view.pointCount[at]!, count = values.length
      if (count === oldCount) {
        let same = true
        for (let i = 0; i < count; i++) if (!Object.is(points.view.x[start + i], values[i]!.x) || !Object.is(points.view.y[start + i], values[i]!.y)) { same = false; break }
        if (same) return
        if (current) {
          const prior: Array<ReturnType<typeof points.read>> = []
          for (let i = 0; i < count; i++) prior.push(points.read(start + i))
          recordUndo(() => { for (let i = 0; i < count; i++) points.write(start + i, prior[i]!); slab.spatialIndex?.pathChanged(at) })
        }
        for (let i = 0; i < count; i++) points.write(start + i, { owner, x: values[i]!.x, y: values[i]!.y, active: 1 })
      } else {
        const oldLength = points.length
        if (current) {
          const oldPath = paths.read(at), prior: Array<ReturnType<typeof points.read>> = []
          for (let i = 0; i < oldCount; i++) prior.push(points.read(start + i))
          recordUndo(() => {
            points.truncate(oldLength); pointRoles.length = oldLength
            for (let i = 0; i < oldCount; i++) points.write(start + i, prior[i]!)
            paths.write(at, oldPath); slab.spatialIndex?.pathChanged(at)
          })
        }
        for (let i = 0; i < oldCount; i++) points.view.active[start + i] = 0
        for (const value of values) takePoint(owner, 'route', value.x, value.y)
        paths.write(at, { owner, pointStart: oldLength, pointCount: count })
      }
      slab.revision++; slab.spatialIndex?.pathChanged(at)
    },
    snapshot(): GeometryView<Unit> {
      return {
        identity, unit, revision: slab.revision, boxRevision: slab.boxRevision,
        boxes: Object.assign(boxes.snapshot(), { role: boxRoles.slice() }),
        points: Object.assign(points.snapshot(), { role: pointRoles.slice() }),
        paths: paths.snapshot(), ellipses: ellipses.snapshot(),
      }
    },
    checkpoint() {
      current = { start: journal.length, revision: slab.revision, parent: current }
      return current
    },
    commit(token) { closing(token, 'commit'); current = token.parent; if (!current) journal.length = 0 },
    rollback(token) {
      closing(token, 'rollback')
      const didChange = slab.revision !== token.revision
      for (let i = journal.length - 1; i >= token.start; i--) journal[i]!()
      journal.length = token.start; current = token.parent
      if (didChange) slab.revision++
    },
  }
  return slab
}
