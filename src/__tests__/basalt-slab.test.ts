import { describe, expect, test } from 'bun:test'
import fc from 'fast-check'
import type { BoxInput, BoxRole, EllipseInput, GeometryCheckpoint, GeometrySlab, GeometryUnit, GeometryView, PathInput, PointInput, PointRole } from '../basalt/core/geometry.ts'
import { BasaltInvariantError } from '../basalt/invariant-error.ts'
import { createIdentityTable } from '../basalt/core/ids.ts'
import { createSpatialIndex } from '../basalt/core/index.ts'
import { createGeometrySlab } from '../basalt/core/slab.ts'
import { rectangleFromEdges, rectangleFromSize } from '../shared/rectangle.ts'
import { fcParameters } from './helpers/fc-parameters.ts'

describe('current route point replacement', () => {
  test('replaces the real two-to-four point route without moving unrelated references or indexing its retired points', () => {
    const slab = createGeometrySlab('raw-pixel', identities())
    const port = slab.appendPoint({ owner: 1, role: 'port', x: -1.3, y: 1 / 6 })
    const label = slab.appendPoint({ owner: 3, role: 'text-anchor', x: 32, y: 64 })
    // beautiful-mermaid-64, B2→B, before/after peer equalization.
    const before = [{ x: 635.5078125, y: 113.890625 }, { x: 635.5078125, y: 141.8125 }]
    const next = [{ x: 738.0234375, y: 113.890625 }, { x: 738.0234375, y: 127.8515625 }, { x: 337.9375, y: 127.8515625 }, { x: 337.9375, y: 141.8125 }]
    const oldStart = slab.points.length
    for (const point of before) slab.appendPoint({ owner: 3, role: 'route', ...point })
    const path = slab.appendPath({ owner: 3, pointStart: oldStart, pointCount: 2 }), snapshot = slab.snapshot(), index = createSpatialIndex(slab)
    slab.replacePathPoints(path, 3, next)
    const start = slab.paths.pointStart[path]!
    expect(slab.paths.owner[path]).toBe(3)
    expect(slab.paths.pointCount[path]).toBe(4)
    expect(Array.from({ length: 4 }, (_, i) => ({ x: slab.points.x[start + i], y: slab.points.y[start + i] }))).toEqual(next)
    expect([slab.points.active[oldStart], slab.points.active[oldStart + 1]]).toEqual([0, 0])
    expect([snapshot.points.active[oldStart], snapshot.points.active[oldStart + 1]]).toEqual([1, 1])
    expect([slab.points.x[port], slab.points.y[port], slab.points.role[port], slab.points.active[port]]).toEqual([-1.3, 1 / 6, 'port', 1])
    expect([slab.points.x[label], slab.points.y[label], slab.points.role[label], slab.points.active[label]]).toEqual([32, 64, 'text-anchor', 1])
    expect(index.pathsTouching(rectangleFromSize(635, 113, 1, 1))).toEqual([path])
    expect(index.pathsTouching(rectangleFromSize(400, 127, 1, 1))).toEqual([path])
    slab.replacePathPoints(path, 3, next.slice(2))
    expect(index.pathsTouching(rectangleFromSize(635, 113, 1, 1))).toEqual([])
    slab.replacePathPoints(path, 3, next)
    next[0]!.x = -99
    expect(slab.points.x[start]).toBe(738.0234375)
  })

  test('nested resizing restores ranges, liveness, coordinates and index results on outer rollback', () => {
    const slab = createGeometrySlab('raw-pixel', identities())
    for (const x of [0.1, 1 / 6]) slab.appendPoint({ owner: 3, role: 'route', x, y: 0 })
    const path = slab.appendPath({ owner: 3, pointStart: 0, pointCount: 2 }), original = rows(slab), index = createSpatialIndex(slab), band = rectangleFromSize(-100, -100, 200, 200)
    const near = rectangleFromSize(-1, -1, 2, 2), outer = slab.checkpoint()
    slab.replacePathPoints(path, 3, [{ x: 10, y: 20 }, { x: 30, y: 40 }, { x: 50, y: 60 }, { x: 70, y: 80 }])
    const appended = slab.paths.pointStart[path]!, inner = slab.checkpoint()
    slab.replacePathPoints(path, 3, [{ x: -5, y: -6 }]); slab.commit(inner)
    expect([index.pathsTouching(band), index.pathsTouching(near)]).toEqual([[path], []])
    const changed = slab.revision
    slab.rollback(outer)
    expect(rows(slab)).toEqual(original)
    expect([slab.points.active[0], slab.points.active[1]]).toEqual([1, 1])
    expect(slab.points.length).toBe(appended)
    expect(slab.revision).toBeGreaterThan(changed)
    expect([index.pathsTouching(band), index.pathsTouching(near)]).toEqual([[path], [path]])
    const noop = slab.checkpoint(), epoch = slab.revision
    slab.replacePathPoints(path, 3, original.points.map(({ x, y }) => ({ x, y })))
    slab.rollback(noop); expect(slab.revision).toBe(epoch)
  })

  test('resizing and rollback preserve an independent model of current paths and spatial membership', () => {
    const coordinate = fc.record({ x: fc.integer({ min: -100, max: 100 }), y: fc.integer({ min: -100, max: 100 }) })
    const operation = fc.record({ path: fc.integer({ min: 0, max: 1 }), values: fc.array(coordinate, { maxLength: 6 }), rollback: fc.boolean() })
    fc.assert(fc.property(fc.array(operation, { maxLength: 20 }), operations => {
      const ids = identities(); ids.intern({ id: 'B->A', role: 'edge', from: 2, to: 1 })
      const slab = createGeometrySlab('raw-pixel', ids), index = createSpatialIndex(slab), band = rectangleFromSize(-1000, -1000, 2000, 2000)
      slab.appendPoint({ owner: 1, role: 'port', x: -50, y: -50 })
      let model = [[{ x: 0, y: 0 }, { x: 10, y: 0 }], [{ x: 100, y: 100 }, { x: 110, y: 100 }]]
      for (const [at, values] of model.entries()) { const pointStart = slab.points.length; for (const value of values) slab.appendPoint({ owner: 3 + at, role: 'route', ...value }); slab.appendPath({ owner: 3 + at, pointStart, pointCount: values.length }) }
      const check = (expected: typeof model) => {
        expected.forEach((values, at) => { const start = slab.paths.pointStart[at]!; expect(slab.paths.pointCount[at]).toBe(values.length); expect(Array.from({ length: values.length }, (_, i) => ({ x: slab.points.x[start + i], y: slab.points.y[start + i] }))).toEqual(values) })
        expect(index.pathsTouching(band)).toEqual(expected.flatMap((values, at) => values.length ? [at] : []))
        expect([...index.emptyPaths()].sort()).toEqual(expected.flatMap((values, at) => values.length ? [] : [at]))
        for (const [at, values] of expected.entries()) if (values.length) {
          const xs = values.map(value => value.x), ys = values.map(value => value.y), right = Math.max(...xs), bottom = Math.max(...ys)
          expect(index.pathsTouching(rectangleFromEdges(right, bottom, right, bottom))).toContain(at)
          expect(index.pathsTouching(rectangleFromEdges(right + 1, Math.min(...ys), right + 1, bottom))).not.toContain(at)
        }
      }
      for (const op of operations) {
        const frame = slab.checkpoint(), next = model.map((values, at) => at === op.path ? op.values : values)
        slab.replacePathPoints(op.path, 3 + op.path, op.values); check(next)
        if (op.rollback) slab.rollback(frame); else { slab.commit(frame); model = next }
        check(model)
      }
    }), fcParameters({ numRuns: 40 }))
  })
})

function identities() {
  const ids = createIdentityTable('group A B A-->B')
  ids.intern({ id: 'group', role: 'group', source: { start: 0, end: 5 } })
  ids.intern({ id: 'A', role: 'node', parent: 0 })
  ids.intern({ id: 'B', role: 'node', parent: 0 })
  ids.intern({ id: 'A->B', role: 'edge', from: 1, to: 2 })
  return ids
}

function rows(slab: GeometryView<GeometryUnit>) {
  return {
    boxes: Array.from({ length: slab.boxes.length }, (_, i): BoxInput => ({ owner: slab.boxes.owner[i]!, role: slab.boxes.role[i]!, x: slab.boxes.x[i]!, y: slab.boxes.y[i]!, width: slab.boxes.width[i]!, height: slab.boxes.height[i]!, right: slab.boxes.right[i]!, bottom: slab.boxes.bottom[i]! })),
    points: Array.from({ length: slab.points.length }, (_, i): PointInput => ({ owner: slab.points.owner[i]!, role: slab.points.role[i]!, x: slab.points.x[i]!, y: slab.points.y[i]! })),
    paths: Array.from({ length: slab.paths.length }, (_, i): PathInput => ({ owner: slab.paths.owner[i]!, pointStart: slab.paths.pointStart[i]!, pointCount: slab.paths.pointCount[i]! })),
    ellipses: Array.from({ length: slab.ellipses.length }, (_, i): EllipseInput => ({ owner: slab.ellipses.owner[i]!, cx: slab.ellipses.cx[i]!, cy: slab.ellipses.cy[i]!, rx: slab.ellipses.rx[i]!, ry: slab.ellipses.ry[i]! })),
  }
}

describe('Basalt identity and geometry ownership', () => {
  test('interns semantic pairs in the request-owned identity table', () => {
    const ids = identities(), roster = ids.entries
    expect(ids.entries[3]).toEqual({ id: 'A->B', role: 'edge', from: 1, to: 2 })
    expect(ids.find('A', 'node')).toBe(1)
    expect(ids.find('A', 'label')).toBeUndefined()
    expect(ids.intern({ id: 'A', role: 'node', parent: 0 })).toBe(1)
    const entry = { id: 'A', role: 'label' as const }
    expect(ids.intern(entry)).toBe(4)
    expect(roster[4]).toBe(entry)
  })

  test('retains raw pixel edges and large exact integer coordinates without narrowing', () => {
    const raw = createGeometrySlab('raw-pixel', identities())
    const bounds = rectangleFromEdges(-48.79, 140.78, 20.13, 149.23)
    raw.appendBox({ owner: 1, role: 'label', ...bounds })
    expect(rows(raw).boxes[0]).toEqual({ owner: 1, role: 'label', ...bounds })
    const grid = createGeometrySlab('layout-grid', identities())
    grid.appendBox({ owner: 1, role: 'node', ...rectangleFromSize(2 ** 40, -(2 ** 40), 128, 256) })
    expect(grid.boxes.x[0]).toBe(2 ** 40)
    expect(grid.boxes.right[0]).toBe(2 ** 40 + 128)
  })

  test('ellipse operands remain exact through nested rollback and output snapshots', () => {
    const slab = createGeometrySlab('raw-pixel', identities()), input = { owner: 1, cx: 140.78, cy: 149.23, rx: 1 / 6, ry: 8.45 }
    const at = slab.appendEllipse(input), snapshot = slab.snapshot(), before = rows(slab)
    input.cx = 99
    expect(rows(snapshot).ellipses[at]).toEqual(before.ellipses[at]!)
    const outer = slab.checkpoint()
    slab.setEllipse(at, { owner: 1, cx: -3, cy: 5, rx: 7, ry: 9 })
    const inner = slab.checkpoint()
    slab.appendEllipse({ owner: 2, cx: 1, cy: 2, rx: 0, ry: 0 }); slab.commit(inner)
    const changed = slab.revision; slab.rollback(outer)
    expect(rows(slab)).toEqual(before); expect(slab.revision).toBeGreaterThan(changed)
    expect(rows(snapshot)).toEqual(before)
    const noop = slab.checkpoint(), unchanged = slab.revision
    slab.setEllipse(at, before.ellipses[at]!); slab.rollback(noop); expect(slab.revision).toBe(unchanged)
    const grid = createGeometrySlab('layout-grid', identities())
    grid.appendEllipse({ owner: 1, cx: 2 ** 40, cy: -(2 ** 40), rx: 128, ry: 256 })
    expect(grid.ellipses.cx[0]).toBe(2 ** 40)
  })

  test('nested checkpoints retain inner commits for outer rollback', () => {
    const slab = createGeometrySlab('cell', identities())
    slab.appendPoint({ owner: 1, role: 'port', x: 2, y: 3 })
    const outer = slab.checkpoint()
    slab.setPoint(0, { owner: 1, role: 'route', x: 5, y: 6 })
    const inner = slab.checkpoint()
    slab.appendPoint({ owner: 1, role: 'route', x: 7, y: 8 })
    slab.appendPath({ owner: 3, pointStart: 0, pointCount: 2 })
    slab.commit(inner)
    const revision = slab.revision
    slab.rollback(outer)
    expect(rows(slab)).toEqual({ boxes: [], points: [{ owner: 1, role: 'port', x: 2, y: 3 }], paths: [], ellipses: [] })
    expect(slab.revision).toBeGreaterThan(revision)
    const noop = slab.checkpoint(), unchanged = slab.revision
    slab.setPoint(0, { owner: 1, role: 'port', x: 2, y: 3 })
    slab.rollback(noop)
    expect(slab.revision).toBe(unchanged)
  })

  test('stable tables expose current typed columns and logical length through growth and rollback', () => {
    const slab = createGeometrySlab('layout-grid', identities()), table = slab.points
    const firstAllocation = table.x, before = slab.snapshot(), token = slab.checkpoint()
    expect(table.length).toBe(0)
    expect(firstAllocation).toBeInstanceOf(Float64Array)
    for (let i = 0; i < 257; i++) slab.appendPoint({ owner: 1, role: 'route', x: i * 128, y: -i * 128 })
    expect(slab.points).toBe(table)
    expect(table.length).toBe(257)
    expect(table.x).not.toBe(firstAllocation)
    expect(table.x.length).toBeGreaterThan(table.length)
    for (let i = 0; i < table.length; i++) expect(table.x[i]).toBe(i * 128)
    expect(table.role.length).toBe(257)
    expect(before.points.length).toBe(0)
    slab.rollback(token)
    expect(table.length).toBe(0)
    expect(table.role.length).toBe(0)
    slab.appendPoint({ owner: 2, role: 'port', x: 7, y: 9 })
    expect(table.length).toBe(1)
    expect(table.x[0]).toBe(7)
    expect(table.role).toEqual(['port'])
  })

  test('metadata and geometry share one nested undo order', () => {
    const slab = createGeometrySlab('raw-pixel', identities()), events: string[] = []
    slab.recordUndo(() => events.push('outside'))
    slab.appendPoint({ owner: 1, role: 'port', x: -0, y: 1 / 6 })
    const outer = slab.checkpoint()
    slab.recordUndo(() => { events.push('outer'); expect(Object.is(slab.points.x[0], -0)).toBe(true) })
    const inner = slab.checkpoint()
    expect(slab.currentCheckpoint).toBe(inner)
    slab.setPoint(0, { owner: 1, role: 'port', x: 2, y: 3 })
    slab.recordUndo(() => { events.push('inner'); expect(slab.points.x[0]).toBe(2) })
    slab.commit(inner)
    expect(slab.currentCheckpoint).toBe(outer)
    // Later undo runs first, then the point write, then the earlier metadata.
    slab.recordUndo(() => events.push('last'))
    slab.rollback(outer)
    expect(events).toEqual(['last', 'inner', 'outer'])
    expect(Object.is(slab.points.x[0], -0)).toBe(true)
    expect(slab.points.y[0]).toBe(1 / 6)
    expect(slab.currentCheckpoint).toBeUndefined()
    const revision = slab.revision, metadata = slab.checkpoint(), nested = slab.checkpoint()
    slab.recordUndo(() => events.push('metadata'))
    slab.commit(nested)
    slab.rollback(metadata)
    expect(events).toEqual(['last', 'inner', 'outer', 'metadata'])
    expect(slab.revision).toBe(revision)
  })
})

function touching(bounds: { x: number; y: number; right: number; bottom: number }, band: ReturnType<typeof rectangleFromSize>) {
  return band.x <= bounds.right && bounds.x <= band.right && band.y <= bounds.bottom && bounds.y <= band.bottom
}
function bruteForce(model: ReturnType<typeof rows>, band: ReturnType<typeof rectangleFromSize>) {
  return {
    boxes: model.boxes.flatMap((box, at) => touching(box, band) ? [at] : []),
    nodes: model.boxes.flatMap((box, at) => box.role === 'node' && touching(box, band) ? [at] : []),
    paths: model.paths.flatMap((path, at) => {
      const points = model.points.slice(path.pointStart, path.pointStart + path.pointCount), xs = points.map(point => point.x), ys = points.map(point => point.y)
      return points.length && touching({ x: Math.min(...xs), y: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) }, band) ? [at] : []
    }),
  }
}

describe('Basalt ordered query bounds', () => {
  test('counts shared edges and corners as hits, never an empty path, and repeats after rollback', () => {
    const slab = createGeometrySlab('raw-pixel', identities())
    const index = createSpatialIndex(slab), query = rectangleFromSize(0, 0, 10, 10)
    expect([index.boxesTouching(query), index.pathsTouching(query)]).toEqual([[], []])
    slab.appendBox({ owner: 1, role: 'node', ...rectangleFromSize(10, 10, 5, 5) })
    slab.appendBox({ owner: 1, role: 'node', ...rectangleFromSize(10.5, 0, 5, 5) })
    slab.appendPoint({ owner: 3, role: 'route', x: -5, y: 5 })
    slab.appendPoint({ owner: 3, role: 'route', x: 0, y: 5 })
    slab.appendPath({ owner: 3, pointStart: 0, pointCount: 0 })
    slab.appendPath({ owner: 3, pointStart: 0, pointCount: 2 })
    expect([index.boxesTouching(query), index.pathsTouching(query)]).toEqual([[0], [1]])
    expect(index.pathsTouching(rectangleFromEdges(-Infinity, -Infinity, Infinity, Infinity))).toEqual([1])
    expect([...index.emptyPaths()]).toEqual([0])
    const token = slab.checkpoint()
    slab.replacePathPoints(1, 3, [{ x: 25, y: 25 }, { x: 30, y: 25 }]); slab.replacePathPoints(0, 3, [{ x: 1, y: 1 }])
    expect([index.pathsTouching(query), [...index.emptyPaths()]]).toEqual([[0], []])
    slab.rollback(token)
    expect([index.pathsTouching(query), [...index.emptyPaths()]]).toEqual([[1], [0]])
  })

  test('role-scoped queries exclude large containers and retain exact rounding fallback through nested undo', () => {
    const slab = createGeometrySlab('raw-pixel', identities()), index = createSpatialIndex(slab)
    slab.appendBox({ owner: 0, role: 'region', ...rectangleFromSize(-1e9, -1e9, 2e9, 2e9) })
    slab.appendBox({ owner: 1, role: 'group', ...rectangleFromSize(-1000, -1000, 2000, 2000) })
    const node = slab.appendBox({ owner: 2, role: 'node', ...rectangleFromSize(60, 60, 20, 20) })
    const band = rectangleFromEdges(64, 64, 64, 64)
    expect(index.boxesTouching(band, 'node')).toEqual([node])
    expect(index.boxesRoundTrip('node')).toBe(true)
    const outer = slab.checkpoint(), raw = rectangleFromEdges(-48.79, 140.78, 20.13, 149.23)
    expect(raw.x + raw.width).not.toBe(raw.right)
    slab.setBox(node, { owner: 2, role: 'node', ...raw })
    expect(index.boxesRoundTrip('node')).toBe(false)
    const inner = slab.checkpoint()
    slab.setBox(node, { owner: 2, role: 'group', ...raw })
    expect(index.boxesRoundTrip('node')).toBe(true)
    expect(index.boxesTouching(band, 'node')).toEqual([])
    slab.rollback(inner)
    expect(index.boxesRoundTrip('node')).toBe(false)
    slab.rollback(outer)
    expect(index.boxesRoundTrip('node')).toBe(true)
    expect(index.boxesTouching(band, 'node')).toEqual([node])
    expect(createSpatialIndex(slab)).toBe(index)
  })

  test('queries equal an independent brute-force model through geometry changes and rollback', () => {
    const item = fc.record({ x: fc.integer({ min: -1000, max: 1000 }), y: fc.integer({ min: -1000, max: 1000 }), width: fc.integer({ min: 0, max: 400 }), height: fc.integer({ min: 0, max: 400 }) })
    fc.assert(fc.property(fc.array(item, { maxLength: 80 }), fc.array(item, { minLength: 1, maxLength: 15 }), (items, queries) => {
      const slab = createGeometrySlab('raw-pixel', identities())
      const model: ReturnType<typeof rows> = { boxes: [], points: [], paths: [], ellipses: [] }
      const index = createSpatialIndex(slab)
      items.forEach((item, i) => {
        const box: BoxInput = { owner: i % 4, role: (['node', 'group', 'label'] as const)[i % 3]!, ...rectangleFromSize(item.x / 100, item.y / 100, item.width / 100, item.height / 100) }
        const point: PointInput = { owner: i % 4, role: 'route', x: item.x / 100, y: item.y / 100 }
        const path: PathInput = { owner: 3, pointStart: 0, pointCount: i + 1 }
        slab.appendBox(box); model.boxes.push(box)
        slab.appendPoint(point); model.points.push(point)
        slab.appendPath(path); model.paths.push(path)
      })
      const check = () => {
        for (const query of queries) {
          const band = rectangleFromSize(query.x / 100, query.y / 100, query.width / 100, query.height / 100)
          expect({ boxes: index.boxesTouching(band), nodes: index.boxesTouching(band, 'node'), paths: index.pathsTouching(band) }).toEqual(bruteForce(model, band))
        }
      }
      check()
      const token = slab.checkpoint(), before = structuredClone(model)
      if (model.points.length) {
        const box: BoxInput = { owner: 1, role: 'marker', ...rectangleFromSize(queries[0]!.x / 100, queries[0]!.y / 100, 0, 0) }
        slab.setBox(0, box); model.boxes[0] = box
        const path: PathInput = { owner: 3, pointStart: 0, pointCount: 0 }
        slab.setPath(0, path); model.paths[0] = path
      }
      check()
      slab.rollback(token)
      model.boxes = before.boxes; model.points = before.points; model.paths = before.paths
      check()
    }), fcParameters({ numRuns: 200 }))
  })
})

// The slab against an ordinary row model with a stack of open checkpoints,
// each holding the rows it opened on. A checkpoint closes innermost first:
// closing any other, an enclosing one or one already closed, throws and
// changes nothing. A revision names one state: a revision seen again is the
// rows it was first seen with.
type SlabModel = { rows: ReturnType<typeof rows> & { active: number[] }; open: Array<{ token: GeometryCheckpoint; rows: SlabModel['rows'] }>; closed: GeometryCheckpoint[]; revisions: Map<number, string> }
type SlabReal = GeometrySlab<GeometryUnit>
type SlabCommand = fc.Command<SlabModel, SlabReal>
test('transaction traces match a row model with a checkpoint stack through growth, nested commits and rollback', () => {
  // Hundredths, so raw-pixel operands are not all integers.
  const coordinate = fc.integer({ min: -50_000, max: 50_000 }).map(value => value / 100), size = fc.nat({ max: 10_000 }).map(value => value / 100), index = fc.nat({ max: 50 })
  const box = fc.record({ owner: fc.nat({ max: 3 }), role: fc.constantFrom<BoxRole>('node', 'label', 'group'), x: coordinate, y: coordinate, width: size, height: size })
    .map(({ x, y, width, height, ...rest }): BoxInput => ({ ...rest, ...rectangleFromEdges(x, y, x + width, y + height) }))
  const point = fc.record({ owner: fc.nat({ max: 3 }), role: fc.constantFrom<PointRole>('route', 'port'), x: coordinate, y: coordinate })
  const ellipse = fc.record({ owner: fc.nat({ max: 3 }), cx: coordinate, cy: coordinate, rx: size, ry: size })
  const values = fc.array(fc.record({ x: coordinate, y: coordinate }), { maxLength: 4 })
  const write = (name: string, valid: (model: SlabModel) => boolean, apply: (model: SlabModel, slab: SlabReal) => void): SlabCommand => ({
    check: valid,
    run(model, slab) {
      const prior = slab.revision
      apply(model, slab)
      expect(slab.revision).toBeGreaterThanOrEqual(prior)
      expect([observed(slab), observed(slab.snapshot())]).toEqual([model.rows, model.rows])
      expect(slab.currentCheckpoint).toBe(model.open.at(-1)?.token)
      const state = JSON.stringify(model.rows), seen = model.revisions.get(slab.revision)
      if (seen !== undefined) expect(state).toBe(seen)
      model.revisions.set(slab.revision, state)
    },
    toString: () => name,
  })
  const appendBox = (input: BoxInput) => write(`appendBox(${JSON.stringify(input)})`, () => true, (model, slab) => { slab.appendBox(input); model.rows.boxes.push(input) })
  const checkpoint = write('checkpoint', () => true, (model, slab) => { model.open.push({ token: slab.checkpoint(), rows: structuredClone(model.rows) }) })
  const closeAnother = (commit: boolean, at: number) => write(`${commit ? 'commit' : 'rollback'}(another ${at})`, model => model.open.length > 1 || model.closed.length > 0, (model, slab) => {
    const others = [...model.open.slice(0, -1).map(frame => frame.token), ...model.closed], token = others[at % others.length]!
    expect(() => commit ? slab.commit(token) : slab.rollback(token)).toThrow(BasaltInvariantError)
  })
  const commands = [
    box.map(appendBox),
    fc.tuple(index, box).map(([at, input]) => write(`setBox(${at}, ${JSON.stringify(input)})`, model => model.rows.boxes.length > 0, (model, slab) => { const row = at % model.rows.boxes.length; slab.setBox(row, input); model.rows.boxes[row] = input })),
    point.map(input => write(`appendPoint(${JSON.stringify(input)})`, () => true, (model, slab) => { slab.appendPoint(input); model.rows.points.push(input); model.rows.active.push(1) })),
    fc.tuple(index, point).map(([at, input]) => write(`setPoint(${at}, ${JSON.stringify(input)})`, model => model.rows.points.length > 0, (model, slab) => { const row = at % model.rows.points.length; slab.setPoint(row, input); model.rows.points[row] = input; model.rows.active[row] = 1 })),
    index.map(at => write(`appendPath(${at})`, () => true, (model, slab) => { const pointStart = at % (model.rows.points.length + 1), input = { owner: 3, pointStart, pointCount: model.rows.points.length - pointStart }; slab.appendPath(input); model.rows.paths.push(input) })),
    fc.tuple(index, index).map(([at, start]) => write(`setPath(${at}, ${start})`, model => model.rows.paths.length > 0, (model, slab) => { const row = at % model.rows.paths.length, pointStart = start % (model.rows.points.length + 1), input = { owner: 3, pointStart, pointCount: model.rows.points.length - pointStart }; slab.setPath(row, input); model.rows.paths[row] = input })),
    ellipse.map(input => write(`appendEllipse(${JSON.stringify(input)})`, () => true, (model, slab) => { slab.appendEllipse(input); model.rows.ellipses.push(input) })),
    fc.tuple(index, ellipse).map(([at, input]) => write(`setEllipse(${at}, ${JSON.stringify(input)})`, model => model.rows.ellipses.length > 0, (model, slab) => { const row = at % model.rows.ellipses.length; slab.setEllipse(row, input); model.rows.ellipses[row] = input })),
    fc.tuple(index, fc.nat({ max: 3 }), values).map(([at, owner, next]) => write(`replacePathPoints(${at}, ${owner}, ${JSON.stringify(next)})`, model => model.rows.paths.length > 0, (model, slab) => {
      const row = at % model.rows.paths.length, { pointStart, pointCount } = model.rows.paths[row]!
      slab.replacePathPoints(row, owner, next)
      if (next.length === pointCount) {
        if (next.every((value, i) => Object.is(model.rows.points[pointStart + i]!.x, value.x) && Object.is(model.rows.points[pointStart + i]!.y, value.y))) return
        next.forEach((value, i) => { model.rows.points[pointStart + i] = { ...model.rows.points[pointStart + i]!, owner, ...value }; model.rows.active[pointStart + i] = 1 })
        return
      }
      for (let i = 0; i < pointCount; i++) model.rows.active[pointStart + i] = 0
      const start = model.rows.points.length
      for (const value of next) { model.rows.points.push({ owner, role: 'route', ...value }); model.rows.active.push(1) }
      model.rows.paths[row] = { owner, pointStart: start, pointCount: next.length }
    })),
    fc.constant(checkpoint),
    fc.constant(write('commit(innermost)', model => model.open.length > 0, (model, slab) => { const { token } = model.open.pop()!; slab.commit(token); model.closed.push(token) })),
    fc.constant(write('rollback(innermost)', model => model.open.length > 0, (model, slab) => { const { token, rows } = model.open.pop()!; slab.rollback(token); model.rows = rows; model.closed.push(token) })),
    fc.tuple(fc.boolean(), index).map(([commit, at]) => closeAnother(commit, at)),
  ]
  fc.assert(fc.property(fc.constantFrom<GeometryUnit>('layout-grid', 'raw-pixel', 'cell'), fc.commands(commands, { maxCommands: 120 }), (unit, trace) => {
    const slab = createGeometrySlab(unit, identities())
    fc.modelRun(() => ({ model: { rows: { boxes: [], points: [], paths: [], ellipses: [], active: [] }, open: [], closed: [], revisions: new Map([[slab.revision, JSON.stringify({ boxes: [], points: [], paths: [], ellipses: [], active: [] })]]) }, real: slab }), trace)
  }), fcParameters({ numRuns: 180, examples: [
    // Close the outer of two open checkpoints. A commit of it used to leave
    // the inner one's later rollback closing nothing and the outer one's
    // rollback running an undo the commit had dropped.
    ...[true, false].map((commit): [GeometryUnit, Iterable<SlabCommand>] => ['raw-pixel', [appendBox({ owner: 1, role: 'node', ...rectangleFromSize(0, 0, 1, 1) }), checkpoint, appendBox({ owner: 2, role: 'node', ...rectangleFromSize(2, 0, 1, 1) }), checkpoint, closeAnother(commit, 0)]]),
  ] }))
})

function observed(view: GeometryView<GeometryUnit>) {
  return { ...rows(view), active: Array.from({ length: view.points.length }, (_, i) => view.points.active[i]!) }
}
