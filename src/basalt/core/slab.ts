import type { BoxColumns, BoxInput, BoxRole, EllipseColumns, EllipseInput, GeometryCheckpoint, GeometrySlab, GeometryUnit, GeometryView, PathColumns, PointColumns, PointInput, PointRole } from './geometry.ts'
import type { IdentityTable } from './tables.ts'

/** Transitional writer association; owned slabs carry the admitted table directly. */
export function slabUsesIdentityTable<Unit extends GeometryUnit>(slab: GeometrySlab<Unit>, identities: IdentityTable): boolean {
  return slab.identities === identities
}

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
  append(row: Record<Key, number>): number {
    const index = this.view.length
    if (index === this.view[this.keys[0]!].length) {
      const arrays: Record<Key, Float64Array> = this.view
      for (const key of this.keys) {
        const grown = new Float64Array(Math.max(8, index * 2))
        grown.set(arrays[key]); arrays[key] = grown
      }
    }
    this.write(index, row)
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
  const point = (input: PointInput) => ({ owner: input.owner, x: input.x, y: input.y, active: 1 })
  const slab: GeometrySlab<Unit> = {
    identity, identities, unit, revision: 0,
    boxes: boxView, points: pointView, paths: paths.view, ellipses: ellipses.view,
    get currentCheckpoint() { return current },
    recordUndo,
    appendBox(input) {
      const prior = boxes.append(input)
      boxRoles.push(input.role)
      recordUndo(() => { boxes.truncate(prior); boxRoles.length = prior; slab.spatialIndex?.update('box', prior) })
      slab.revision++; slab.spatialIndex?.update('box', prior)
      return prior
    },
    setBox(at, input) {
      if (boxes.same(at, input) && boxRoles[at] === input.role) return
      if (current) {
        const old = boxes.read(at), role = boxRoles[at]!
        recordUndo(() => { boxes.write(at, old); boxRoles[at] = role; slab.spatialIndex?.update('box', at) })
      }
      boxes.write(at, input); boxRoles[at] = input.role
      slab.revision++; slab.spatialIndex?.update('box', at)
    },
    appendEllipse(input) {
      const prior = ellipses.append(input)
      recordUndo(() => { ellipses.truncate(prior); slab.spatialIndex?.update('ellipse', prior) }); slab.revision++; slab.spatialIndex?.update('ellipse', prior)
      return prior
    },
    setEllipse(at, input) {
      if (ellipses.same(at, input)) return
      if (current) { const old = ellipses.read(at); recordUndo(() => { ellipses.write(at, old); slab.spatialIndex?.update('ellipse', at) }) }
      ellipses.write(at, input); slab.revision++; slab.spatialIndex?.update('ellipse', at)
    },
    appendPoint(input) {
      const prior = points.append(point(input))
      pointRoles.push(input.role)
      recordUndo(() => { points.truncate(prior); pointRoles.length = prior; slab.spatialIndex?.update('point', prior) }); slab.revision++; slab.spatialIndex?.update('point', prior)
      return prior
    },
    setPoint(at, input) {
      const row = point(input)
      if (points.same(at, row) && pointRoles[at] === input.role) return
      if (current) {
        const old = points.read(at), role = pointRoles[at]!
        recordUndo(() => { points.write(at, old); pointRoles[at] = role; slab.spatialIndex?.update('point', at) })
      }
      points.write(at, row); pointRoles[at] = input.role; slab.revision++; slab.spatialIndex?.update('point', at)
    },
    appendPath(input) {
      const prior = paths.append(input)
      recordUndo(() => { paths.truncate(prior); slab.spatialIndex?.update('path', prior) }); slab.revision++; slab.spatialIndex?.update('path', prior)
      return prior
    },
    setPath(at, input) {
      if (paths.same(at, input)) return
      if (current) { const old = paths.read(at); recordUndo(() => { paths.write(at, old); slab.spatialIndex?.update('path', at) }) }
      paths.write(at, input); slab.revision++; slab.spatialIndex?.update('path', at)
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
          recordUndo(() => { for (let i = 0; i < count; i++) points.write(start + i, prior[i]!); slab.spatialIndex?.update('path', at) })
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
            paths.write(at, oldPath); slab.spatialIndex?.update('path', at)
          })
        }
        for (let i = 0; i < oldCount; i++) points.view.active[start + i] = 0
        for (const value of values) { points.append({ owner, x: value.x, y: value.y, active: 1 }); pointRoles.push('route') }
        paths.write(at, { owner, pointStart: oldLength, pointCount: count })
      }
      slab.revision++; slab.spatialIndex?.update('path', at)
    },
    snapshot(): GeometryView<Unit> {
      return {
        identity, unit, revision: slab.revision,
        boxes: Object.assign(boxes.snapshot(), { role: boxRoles.slice() }),
        points: Object.assign(points.snapshot(), { role: pointRoles.slice() }),
        paths: paths.snapshot(), ellipses: ellipses.snapshot(),
      }
    },
    checkpoint() {
      current = { start: journal.length, revision: slab.revision, parent: current }
      return current
    },
    commit(token) { current = token.parent; if (!current) journal.length = 0 },
    rollback(token) {
      const didChange = slab.revision !== token.revision
      for (let i = journal.length - 1; i >= token.start; i--) journal[i]!()
      journal.length = token.start; current = token.parent
      if (didChange) slab.revision++
      slab.spatialIndex?.update()
    },
  }
  return slab
}
