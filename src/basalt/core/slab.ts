import type { BoxColumns, BoxInput, BoxRole, EllipseInput, GeometryCheckpoint, GeometrySlab, GeometryUnit, GeometryView, NumericColumn, PathInput, PointColumns, PointInput, PointRole } from './geometry.ts'
import type { IdentityTable } from './tables.ts'

const identityTables = new WeakMap<object, IdentityTable>()

/** Numeric owner indices are meaningful only in the table that owns the slab. */
export function slabUsesIdentityTable<Unit extends GeometryUnit>(slab: GeometrySlab<Unit>, identities: IdentityTable): boolean {
  return identityTables.get(slab) === identities
}

/** Indexed read access without exporting a backing buffer or any writer. */
function column(values: () => Float64Array, length: () => number): NumericColumn {
  const target = Object.freeze({ get length() { return length() } })
  return new Proxy(target, {
    get(target, key, receiver) {
      if (typeof key === 'string' && /^(0|[1-9]\d*)$/.test(key)) {
        const index = Number(key)
        return index < length() ? values()[index] : undefined
      }
      return Reflect.get(target, key, receiver)
    },
  }) as NumericColumn
}

function readonlyRoles<Role>(roles: Role[]): readonly Role[] {
  const reject = (): never => { throw new TypeError('Geometry roles are read-only') }
  return new Proxy(roles, { set: reject, defineProperty: reject, deleteProperty: reject, setPrototypeOf: reject, preventExtensions: reject })
}

class Columns<Key extends string> {
  readonly keys: readonly Key[]
  #arrays: Record<Key, Float64Array>
  #length = 0
  #capacity = 8
  readonly view: Readonly<Record<Key, NumericColumn>>
  constructor(keys: readonly Key[]) {
    this.keys = keys
    this.#arrays = Object.fromEntries(keys.map(key => [key, new Float64Array(this.#capacity)])) as Record<Key, Float64Array>
    this.view = Object.freeze(Object.fromEntries(keys.map(key => [key, column(() => this.#arrays[key], () => this.#length)]))) as Record<Key, NumericColumn>
  }
  get length(): number { return this.#length }
  read(index: number): Record<Key, number> { return Object.fromEntries(this.keys.map(key => [key, this.#arrays[key][index]!])) as Record<Key, number> }
  same(index: number, row: Record<Key, number>): boolean { return this.keys.every(key => Object.is(this.#arrays[key][index], row[key])) }
  write(index: number, row: Record<Key, number>): void { for (const key of this.keys) this.#arrays[key][index] = row[key] }
  append(row: Record<Key, number>): number {
    if (this.#length === this.#capacity) {
      this.#capacity *= 2
      for (const key of this.keys) {
        const grown = new Float64Array(this.#capacity)
        grown.set(this.#arrays[key]); this.#arrays[key] = grown
      }
    }
    const index = this.#length++
    this.write(index, row)
    return index
  }
  truncate(length: number): void { this.#length = length }
  snapshot(): Readonly<Record<Key, NumericColumn>> {
    return Object.freeze(Object.fromEntries(this.keys.map(key => {
      const detached = this.#arrays[key].slice(0, this.#length)
      return [key, column(() => detached, () => detached.length)]
    }))) as Record<Key, NumericColumn>
  }
}

/** Exact storage only: units are declared by the owning adapter, never snapped.
 * Every externally visible column is read-only even at runtime. Mutations
 * journal only changed rows; committed outer work drops its journal.
 */
export function createGeometrySlab<Unit extends GeometryUnit>(unit: Unit, identities: IdentityTable): GeometrySlab<Unit> {
  if (unit !== 'layout-grid' && unit !== 'raw-pixel' && unit !== 'cell') throw new TypeError('Unknown slab unit')
  const identity = Symbol('geometry slab')
  const boxes = new Columns(['owner', 'x', 'y', 'width', 'height', 'right', 'bottom'] as const)
  const points = new Columns(['owner', 'x', 'y', 'active'] as const)
  const paths = new Columns(['owner', 'pointStart', 'pointCount'] as const)
  const ellipses = new Columns(['owner', 'cx', 'cy', 'rx', 'ry'] as const)
  const boxRoles: BoxRole[] = [], pointRoles: PointRole[] = []
  const boxView: BoxColumns = Object.freeze({ ...boxes.view, role: readonlyRoles(boxRoles) })
  const pointView: PointColumns = Object.freeze({ ...points.view, role: readonlyRoles(pointRoles) })
  let revision = 0
  const journal: Array<() => void> = []
  const frames: Array<{ token: GeometryCheckpoint; start: number }> = []
  const changed = (undo: () => void): void => { if (frames.length) journal.push(undo); revision++ }
  const index = (value: number, length: number): void => {
    if (!Number.isSafeInteger(value) || value < 0 || value >= length) throw new RangeError('Geometry reference is outside its table')
  }
  const owner = (value: number): void => index(value, identities.entries.length)
  const coordinate = (value: number): void => {
    if (!Number.isFinite(value) || unit !== 'raw-pixel' && !Number.isSafeInteger(value)) throw new RangeError(`Invalid ${unit} coordinate`)
  }
  const box = (input: BoxInput): BoxInput => {
    const row: BoxInput = { owner: input.owner, role: input.role, x: input.x, y: input.y, width: input.width, height: input.height, right: input.right, bottom: input.bottom }
    owner(row.owner)
    for (const value of [row.x, row.y, row.width, row.height, row.right, row.bottom]) coordinate(value)
    if (!['node', 'group', 'label', 'marker', 'region'].includes(row.role) || row.width < 0 || row.height < 0 || row.right < row.x || row.bottom < row.y) throw new RangeError('Invalid box dimensions, edges or role')
    return row
  }
  const ellipse = (input: EllipseInput): EllipseInput => {
    const row = { owner: input.owner, cx: input.cx, cy: input.cy, rx: input.rx, ry: input.ry }
    owner(row.owner)
    for (const value of [row.cx, row.cy, row.rx, row.ry]) coordinate(value)
    if (row.rx < 0 || row.ry < 0 || ![row.cx - row.rx, row.cx + row.rx, row.cy - row.ry, row.cy + row.ry].every(Number.isFinite)) throw new RangeError('Invalid ellipse radii or bounds')
    return row
  }
  const point = (input: PointInput) => {
    const row = { owner: input.owner, role: input.role, x: input.x, y: input.y, active: 1 }
    owner(row.owner); coordinate(row.x); coordinate(row.y)
    if (row.role !== 'route' && row.role !== 'curve-control' && row.role !== 'shape-vertex' && row.role !== 'port' && row.role !== 'text-anchor') throw new RangeError('Invalid point role')
    return row
  }
  const path = (input: PathInput): PathInput => {
    const row = { owner: input.owner, pointStart: input.pointStart, pointCount: input.pointCount }
    owner(row.owner)
    if (!Number.isSafeInteger(row.pointStart) || !Number.isSafeInteger(row.pointCount) || row.pointStart < 0 || row.pointCount < 0 || row.pointStart > points.length || row.pointCount > points.length - row.pointStart) throw new RangeError('Invalid path point range')
    for (let at = row.pointStart; at < row.pointStart + row.pointCount; at++) if (points.view.active[at] !== 1) throw new RangeError('Path references a retired point')
    return row
  }
  const close = (token: GeometryCheckpoint): number => {
    const frame = frames.at(-1)
    if (!frame || frame.token !== token) throw new Error('Checkpoint must be live, slab-owned and closed in LIFO order')
    frames.pop()
    return frame.start
  }
  const slab: GeometrySlab<Unit> = {
    identity, unit,
    get revision() { return revision },
    boxes: boxView, points: pointView, paths: paths.view, ellipses: ellipses.view,
    appendBox(input) {
      const row = box(input), prior = boxes.length
      boxes.append(row); boxRoles.push(row.role)
      changed(() => { boxes.truncate(prior); boxRoles.length = prior })
      return prior
    },
    setBox(at, input) {
      index(at, boxes.length)
      const row = box(input)
      if (boxes.same(at, row) && boxRoles[at] === row.role) return
      const old = boxes.read(at), role = boxRoles[at]!
      boxes.write(at, row); boxRoles[at] = row.role
      changed(() => { boxes.write(at, old); boxRoles[at] = role })
    },
    appendEllipse(input) {
      const row = ellipse(input), prior = ellipses.length
      ellipses.append(row); changed(() => ellipses.truncate(prior))
      return prior
    },
    setEllipse(at, input) {
      index(at, ellipses.length)
      const row = ellipse(input)
      if (ellipses.same(at, row)) return
      const old = ellipses.read(at)
      ellipses.write(at, row); changed(() => ellipses.write(at, old))
    },
    appendPoint(input) {
      const row = point(input), prior = points.length
      points.append(row); pointRoles.push(row.role)
      changed(() => { points.truncate(prior); pointRoles.length = prior })
      return prior
    },
    setPoint(at, input) {
      index(at, points.length)
      if (points.view.active[at] !== 1) throw new RangeError('Cannot write a retired point')
      const row = point(input)
      if (points.same(at, row) && pointRoles[at] === row.role) return
      const old = points.read(at), role = pointRoles[at]!
      points.write(at, row); pointRoles[at] = row.role
      changed(() => { points.write(at, old); pointRoles[at] = role })
    },
    appendPath(input) {
      const row = path(input), prior = paths.length
      paths.append(row); changed(() => paths.truncate(prior))
      return prior
    },
    setPath(at, input) {
      index(at, paths.length)
      const row = path(input)
      if (paths.same(at, row)) return
      const old = paths.read(at)
      paths.write(at, row); changed(() => paths.write(at, old))
    },
    replacePathPoints(at, expectedOwner, values) {
      index(at, paths.length); owner(expectedOwner)
      const oldPath = paths.read(at)
      if (oldPath.owner !== expectedOwner) throw new RangeError('Path replacement owner disagrees with its path')
      const count = values.length
      if (!Number.isSafeInteger(count) || count < 0) throw new RangeError('Invalid replacement point count')
      const next: ReturnType<typeof point>[] = []
      for (let i = 0; i < count; i++) next.push(point({ owner: expectedOwner, role: 'route', x: values[i]!.x, y: values[i]!.y }))
      const end = oldPath.pointStart + oldPath.pointCount
      const prior: ReturnType<typeof points.read>[] = []
      for (let i = oldPath.pointStart; i < end; i++) {
        const row = points.read(i)
        if (row.active !== 1 || row.owner !== expectedOwner || pointRoles[i] !== 'route') throw new RangeError('Path replacement requires current owner-bound route points')
        prior.push(row)
      }
      for (let other = 0; other < paths.length; other++) {
        if (other === at) continue
        const row = paths.read(other)
        if (oldPath.pointCount && row.pointCount && oldPath.pointStart < row.pointStart + row.pointCount && row.pointStart < end) throw new RangeError('Cannot replace a shared path point range')
      }
      if (count === oldPath.pointCount) {
        if (next.every((row, i) => points.same(oldPath.pointStart + i, row))) return
        next.forEach((row, i) => points.write(oldPath.pointStart + i, row))
        changed(() => prior.forEach((row, i) => points.write(oldPath.pointStart + i, row)))
        return
      }
      const oldLength = points.length
      prior.forEach((row, i) => points.write(oldPath.pointStart + i, { ...row, active: 0 }))
      for (const row of next) { points.append(row); pointRoles.push('route') }
      paths.write(at, { owner: expectedOwner, pointStart: oldLength, pointCount: count })
      changed(() => {
        points.truncate(oldLength); pointRoles.length = oldLength
        prior.forEach((row, i) => points.write(oldPath.pointStart + i, row))
        paths.write(at, oldPath)
      })
    },
    snapshot(): GeometryView<Unit> {
      return Object.freeze({
        identity, unit, revision,
        boxes: Object.freeze({ ...boxes.snapshot(), role: Object.freeze([...boxRoles]) }),
        points: Object.freeze({ ...points.snapshot(), role: Object.freeze([...pointRoles]) }),
        paths: paths.snapshot(),
        ellipses: ellipses.snapshot(),
      })
    },
    checkpoint() {
      const token = Object.freeze({}) as GeometryCheckpoint
      frames.push({ token, start: journal.length })
      return token
    },
    commit(token) { close(token); if (!frames.length) journal.length = 0 },
    rollback(token) {
      const start = close(token), didChange = journal.length > start
      for (let i = journal.length - 1; i >= start; i--) journal[i]!()
      journal.length = start
      if (didChange) revision++
    },
  }
  const owned = Object.freeze(slab)
  identityTables.set(owned, identities)
  return owned
}
