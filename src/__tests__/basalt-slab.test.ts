import { describe, expect, test } from 'bun:test'
import fc from 'fast-check'
import type { BoxInput, EllipseInput, GeometryCheckpoint, GeometryUnit, GeometryView, PathInput, PointInput, PrimitiveRef } from '../basalt/core/geometry.ts'
import { createIdentityTable } from '../basalt/core/ids.ts'
import { createSpatialIndex } from '../basalt/core/index.ts'
import { createGeometrySlab } from '../basalt/core/slab.ts'
import { rectangleFromEdges, rectangleFromSize } from '../shared/rectangle.ts'
import { fcParameters } from './helpers/fc-parameters.ts'

describe('current route point replacement', () => {
  test('replaces the real two-to-four point route without moving unrelated references or indexing retired points', () => {
    const slab = createGeometrySlab('raw-pixel', identities())
    const port = slab.appendPoint({ owner: 1, role: 'port', x: -1.3, y: 1 / 6 })
    const label = slab.appendPoint({ owner: 3, role: 'text-anchor', x: 32, y: 64 })
    // beautiful-mermaid-64, B2→B, before/after peer equalization.
    const before = [{ x: 635.5078125, y: 113.890625 }, { x: 635.5078125, y: 141.8125 }]
    const next = [{ x: 738.0234375, y: 113.890625 }, { x: 738.0234375, y: 127.8515625 }, { x: 337.9375, y: 127.8515625 }, { x: 337.9375, y: 141.8125 }]
    const oldStart = slab.points.x.length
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
    const hits = index.query(rectangleFromSize(635, 113, 1, 1), 'touching')
    expect(hits.some(hit => hit.kind === 'point' && (hit.index === oldStart || hit.index === oldStart + 1))).toBe(false)
    expect(hits).toContainEqual({ kind: 'path', index: path })
    next[0]!.x = -99
    expect(slab.points.x[start]).toBe(738.0234375)
    const unchanged = slab.revision
    expect(() => slab.appendPath({ owner: 3, pointStart: oldStart, pointCount: 2 })).toThrow('retired')
    expect(() => slab.setPath(path, { owner: 3, pointStart: oldStart, pointCount: 2 })).toThrow('retired')
    expect(() => slab.setPoint(oldStart, { owner: 3, role: 'route', x: 0, y: 0 })).toThrow('retired')
    expect(() => { (slab.points.active as unknown as number[])[oldStart] = 1 }).toThrow()
    expect(slab.revision).toBe(unchanged)
  })

  test('validates the whole batch and rejects foreign, shared or non-route ownership before mutation', () => {
    const slab = createGeometrySlab('cell', identities())
    for (const x of [0, 10]) slab.appendPoint({ owner: 3, role: 'route', x, y: 0 })
    const path = slab.appendPath({ owner: 3, pointStart: 0, pointCount: 2 })
    const before = rows(slab), revision = slab.revision
    for (const run of [() => slab.replacePathPoints(path, 1, [{ x: 1, y: 2 }]), () => slab.replacePathPoints(path, 3, [{ x: 5, y: 6 }, { x: NaN, y: 0 }]), () => slab.replacePathPoints(path, 3, [{ x: 0.5, y: 0 }])]) {
      expect(run).toThrow(); expect(rows(slab)).toEqual(before); expect(slab.revision).toBe(revision)
    }
    slab.appendPath({ owner: 3, pointStart: 0, pointCount: 1 })
    const shared = rows(slab), sharedRevision = slab.revision
    expect(() => slab.replacePathPoints(path, 3, [{ x: 2, y: 3 }])).toThrow('shared')
    expect(rows(slab)).toEqual(shared); expect(slab.revision).toBe(sharedRevision)
    for (const [owner, role] of [[1, 'route'], [3, 'port'], [3, 'shape-vertex']] as const) {
      const at = slab.appendPoint({ owner, role, x: 20, y: 30 }), foreign = slab.appendPath({ owner: 3, pointStart: at, pointCount: 1 }), saved = rows(slab), epoch = slab.revision
      expect(() => slab.replacePathPoints(foreign, 3, [{ x: 40, y: 50 }])).toThrow('owner-bound')
      expect(rows(slab)).toEqual(saved); expect(slab.revision).toBe(epoch)
    }
  })

  test('nested resizing restores ranges, liveness, coordinates and index results on outer rollback', () => {
    const slab = createGeometrySlab('raw-pixel', identities())
    for (const x of [0.1, 1 / 6]) slab.appendPoint({ owner: 3, role: 'route', x, y: 0 })
    const path = slab.appendPath({ owner: 3, pointStart: 0, pointCount: 2 }), original = rows(slab), index = createSpatialIndex(slab), band = rectangleFromSize(-100, -100, 200, 200)
    const oldHits = index.query(band, 'touching'), outer = slab.checkpoint()
    slab.replacePathPoints(path, 3, [{ x: 10, y: 20 }, { x: 30, y: 40 }, { x: 50, y: 60 }, { x: 70, y: 80 }])
    const appended = slab.paths.pointStart[path]!, inner = slab.checkpoint()
    slab.replacePathPoints(path, 3, [{ x: -5, y: -6 }]); slab.commit(inner)
    index.query(band, 'touching')
    const changed = slab.revision
    slab.rollback(outer)
    expect(rows(slab)).toEqual(original)
    expect([slab.points.active[0], slab.points.active[1]]).toEqual([1, 1])
    expect(slab.points.x[appended]).toBeUndefined()
    expect(slab.revision).toBeGreaterThan(changed)
    expect(index.query(band, 'touching')).toEqual(oldHits)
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
      for (const [at, values] of model.entries()) { const pointStart = slab.points.x.length; for (const value of values) slab.appendPoint({ owner: 3 + at, role: 'route', ...value }); slab.appendPath({ owner: 3 + at, pointStart, pointCount: values.length }) }
      const check = (expected: typeof model) => {
        expected.forEach((values, at) => { const start = slab.paths.pointStart[at]!; expect(slab.paths.pointCount[at]).toBe(values.length); expect(Array.from({ length: values.length }, (_, i) => ({ x: slab.points.x[start + i], y: slab.points.y[start + i] }))).toEqual(values) })
        const hits = index.query(band, 'touching')
        const actual = hits.filter(hit => hit.kind === 'point').map(hit => [slab.points.owner[hit.index], slab.points.x[hit.index], slab.points.y[hit.index]]).map(value => JSON.stringify(value)).sort()
        const wanted = [[1, -50, -50], ...expected.flatMap((values, at) => values.map(value => [3 + at, value.x, value.y]))].map(value => JSON.stringify(value)).sort()
        expect(actual).toEqual(wanted)
        expect(hits.filter(hit => hit.kind === 'path').map(hit => hit.index)).toEqual(expected.flatMap((values, at) => values.length ? [at] : []))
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
    boxes: Array.from({ length: slab.boxes.owner.length }, (_, i): BoxInput => ({ owner: slab.boxes.owner[i]!, role: slab.boxes.role[i]!, x: slab.boxes.x[i]!, y: slab.boxes.y[i]!, width: slab.boxes.width[i]!, height: slab.boxes.height[i]!, right: slab.boxes.right[i]!, bottom: slab.boxes.bottom[i]! })),
    points: Array.from({ length: slab.points.owner.length }, (_, i): PointInput => ({ owner: slab.points.owner[i]!, role: slab.points.role[i]!, x: slab.points.x[i]!, y: slab.points.y[i]! })),
    paths: Array.from({ length: slab.paths.owner.length }, (_, i): PathInput => ({ owner: slab.paths.owner[i]!, pointStart: slab.paths.pointStart[i]!, pointCount: slab.paths.pointCount[i]! })),
    ellipses: Array.from({ length: slab.ellipses.owner.length }, (_, i): EllipseInput => ({ owner: slab.ellipses.owner[i]!, cx: slab.ellipses.cx[i]!, cy: slab.ellipses.cy[i]!, rx: slab.ellipses.rx[i]!, ry: slab.ellipses.ry[i]! })),
  }
}

describe('Basalt identity and geometry ownership', () => {
  test('interns the semantic pair, preserving references and source ownership without overwrite', () => {
    const ids = identities()
    const roster = ids.entries
    expect(ids.entries[3]).toEqual({ id: 'A->B', role: 'edge', from: 1, to: 2 })
    expect(ids.find('A', 'node')).toBe(1)
    expect(ids.find('A', 'label')).toBeUndefined()
    expect(ids.intern({ id: 'A', role: 'node', parent: 0 })).toBe(1)
    expect(ids.intern({ id: 'A', role: 'label' })).toBe(4)
    expect(() => ids.intern({ id: 'A', role: 'node', parent: 2 })).toThrow('Conflicting')
    expect(() => ids.intern({ id: 'bad', role: 'edge', from: 99 })).toThrow()
    expect(() => ids.intern({ id: 'bad', role: 'node', source: { start: 0, end: 100 } })).toThrow()
    const input = { id: 'retained', role: 'node' as const, classNames: ['first'], source: { start: 0, end: 3 } }
    const at = ids.intern(input)
    expect(roster[at]).toBe(ids.entries[at])
    input.classNames[0] = 'changed'; input.source.end = 9
    expect(ids.entries[at]!.classNames).toEqual(['first'])
    expect(ids.entries[at]!.source).toEqual({ start: 0, end: 3 })
    expect(() => (ids.entries as unknown as unknown[]).push({})).toThrow()
    expect(() => { (ids.entries[at]!.source as { end: number }).end = 10 }).toThrow()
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

  test('rejects invalid rows atomically and exposes no mutation path through views or snapshots', () => {
    const slab = createGeometrySlab('cell', identities())
    const input = { owner: 1, role: 'node' as const, ...rectangleFromSize(1, 2, 3, 4) }
    slab.appendBox(input)
    input.x = 99
    expect(slab.boxes.x[0]).toBe(1)
    const before = rows(slab), revision = slab.revision
    for (const change of [{ x: 1.5 }, { owner: 100 }, { width: -1 }, { right: -10 }, { y: Infinity }, { bottom: NaN }]) {
      expect(() => slab.setBox(0, { ...before.boxes[0]!, ...change })).toThrow()
      expect(rows(slab)).toEqual(before)
      expect(slab.revision).toBe(revision)
    }
    expect(() => slab.setBox(-1, before.boxes[0]!)).toThrow()
    expect(() => slab.appendPath({ owner: 3, pointStart: 0, pointCount: 1 })).toThrow()
    const snapshot = slab.snapshot()
    for (const view of [slab, snapshot]) {
      expect(() => { (view.boxes.x as unknown as number[])[0] = 77 }).toThrow()
      expect(() => Object.defineProperty(view.boxes.x, '0', { value: 77 })).toThrow()
      expect(() => { (view.boxes.role as string[])[0] = 'marker' }).toThrow()
      expect(() => (view.boxes.role as string[]).push('marker')).toThrow()
      expect((view.boxes.x as unknown as { buffer?: unknown }).buffer).toBeUndefined()
      expect((view.boxes.x as unknown as { set?: unknown }).set).toBeUndefined()
    }
    slab.setBox(0, { ...before.boxes[0]!, ...rectangleFromSize(10, 20, 30, 40) })
    expect(rows(snapshot)).toEqual(before)
    expect(snapshot.revision).toBe(revision)
    expect(snapshot.identity).toBe(slab.identity)
    expect(createGeometrySlab('cell', identities()).identity).not.toBe(slab.identity)
  })

  test('ellipse centers and radii retain exact custody, reject invalid writes and detach through nested rollback', () => {
    const slab = createGeometrySlab('raw-pixel', identities()), input = { owner: 1, cx: 140.78, cy: 149.23, rx: 1 / 6, ry: 8.45 }
    const at = slab.appendEllipse(input), snapshot = slab.snapshot(), before = rows(slab), epoch = slab.revision
    input.cx = 99
    expect(rows(snapshot).ellipses[at]).toEqual(before.ellipses[at]!)
    for (const change of [{ owner: 100 }, { rx: -1 }, { ry: Infinity }, { cy: NaN }, { cx: Number.MAX_VALUE, rx: Number.MAX_VALUE }]) {
      expect(() => slab.setEllipse(at, { ...before.ellipses[at]!, ...change })).toThrow()
      expect(rows(slab)).toEqual(before); expect(slab.revision).toBe(epoch)
    }
    for (const view of [slab, snapshot]) {
      expect(() => { (view.ellipses.cx as unknown as number[])[at] = 77 }).toThrow()
      expect((view.ellipses.cx as unknown as { buffer?: unknown }).buffer).toBeUndefined()
    }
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
    expect(() => grid.appendEllipse({ owner: 1, cx: 0.5, cy: 0, rx: 1, ry: 1 })).toThrow()
    expect(() => grid.appendEllipse({ owner: 1, cx: 0, cy: 0, rx: 0.5, ry: 1 })).toThrow()
  })

  test('nested checkpoints retain inner commits for outer rollback and reject foreign/reused tokens', () => {
    const slab = createGeometrySlab('cell', identities()), other = createGeometrySlab('cell', identities())
    slab.appendPoint({ owner: 1, role: 'port', x: 2, y: 3 })
    const outer = slab.checkpoint()
    slab.setPoint(0, { owner: 1, role: 'route', x: 5, y: 6 })
    const inner = slab.checkpoint()
    slab.appendPoint({ owner: 1, role: 'route', x: 7, y: 8 })
    slab.appendPath({ owner: 3, pointStart: 0, pointCount: 2 })
    expect(() => slab.rollback(outer)).toThrow('LIFO')
    expect(() => other.commit(inner)).toThrow('slab-owned')
    slab.commit(inner)
    const revision = slab.revision
    slab.rollback(outer)
    expect(rows(slab)).toEqual({ boxes: [], points: [{ owner: 1, role: 'port', x: 2, y: 3 }], paths: [], ellipses: [] })
    expect(slab.revision).toBeGreaterThan(revision)
    expect(() => slab.rollback(outer)).toThrow()
    const noop = slab.checkpoint(), unchanged = slab.revision
    slab.setPoint(0, { owner: 1, role: 'port', x: 2, y: 3 })
    slab.rollback(noop)
    expect(slab.revision).toBe(unchanged)
  })

  test('retained read views follow storage growth while earlier snapshots stay detached', () => {
    const slab = createGeometrySlab('layout-grid', identities())
    const coordinates = slab.points.x, roles = slab.points.role
    const before = slab.snapshot(), token = slab.checkpoint()
    for (let i = 0; i < 257; i++) slab.appendPoint({ owner: 1, role: 'route', x: i * 128, y: -i * 128 })
    expect(coordinates.length).toBe(257)
    for (let i = 0; i < 257; i++) expect(coordinates[i]).toBe(i * 128)
    expect(roles.length).toBe(257)
    expect(before.points.x.length).toBe(0)
    slab.rollback(token)
    expect(coordinates.length).toBe(0)
    expect(coordinates[0]).toBeUndefined()
    slab.appendPoint({ owner: 2, role: 'port', x: 7, y: 9 })
    expect(coordinates[0]).toBe(7)
    expect(Array.from(roles)).toEqual(['port'])
  })
})

function bruteForce(model: ReturnType<typeof rows>, band: ReturnType<typeof rectangleFromSize>, contact: 'interior' | 'touching') {
  const candidates: Array<{ kind: PrimitiveRef['kind']; index: number; x: number; y: number; right: number; bottom: number }> = []
  model.boxes.forEach((box, index) => candidates.push({ ...box, kind: 'box', index }))
  model.points.forEach((point, index) => candidates.push({ kind: 'point', index, x: point.x, y: point.y, right: point.x, bottom: point.y }))
  model.paths.forEach((path, index) => {
    const points = model.points.slice(path.pointStart, path.pointStart + path.pointCount)
    if (points.length) candidates.push({ kind: 'path', index, x: Math.min(...points.map(point => point.x)), y: Math.min(...points.map(point => point.y)), right: Math.max(...points.map(point => point.x)), bottom: Math.max(...points.map(point => point.y)) })
  })
  model.ellipses.forEach((ellipse, index) => candidates.push({ kind: 'ellipse', index, x: ellipse.cx - ellipse.rx, y: ellipse.cy - ellipse.ry, right: ellipse.cx + ellipse.rx, bottom: ellipse.cy + ellipse.ry }))
  return candidates.filter(b => contact === 'interior'
    ? band.x < b.right && b.x < band.right && band.y < b.bottom && b.y < band.bottom
    : band.x <= b.right && b.x <= band.right && band.y <= b.bottom && b.y <= band.bottom).map(({ kind, index }) => ({ kind, index }))
}

describe('Basalt uniform-grid query bounds', () => {
  test('keeps zero-size interior and touching rules, empty paths, and repeated queries after rollback', () => {
    const slab = createGeometrySlab('raw-pixel', identities())
    const index = createSpatialIndex(slab)
    expect(index.query(rectangleFromSize(0, 0, 10, 10), 'interior')).toEqual([])
    slab.appendBox({ owner: 1, role: 'node', ...rectangleFromSize(0, 0, 10, 10) })
    slab.appendPoint({ owner: 1, role: 'port', x: 0, y: 5 })
    slab.appendPoint({ owner: 2, role: 'port', x: 5, y: 5 })
    slab.appendPath({ owner: 3, pointStart: 0, pointCount: 0 })
    slab.appendPath({ owner: 3, pointStart: 0, pointCount: 2 })
    const query = rectangleFromSize(0, 0, 10, 10)
    expect(index.query(query, 'interior')).toEqual([{ kind: 'box', index: 0 }, { kind: 'point', index: 1 }, { kind: 'path', index: 1 }])
    expect(index.query(query, 'touching')).toEqual([{ kind: 'box', index: 0 }, { kind: 'point', index: 0 }, { kind: 'point', index: 1 }, { kind: 'path', index: 1 }])
    const before = index.query(query, 'interior'), token = slab.checkpoint()
    slab.setPoint(1, { owner: 2, role: 'port', x: 25, y: 25 })
    expect(index.query(query, 'interior')).toEqual([{ kind: 'box', index: 0 }, { kind: 'path', index: 1 }])
    slab.rollback(token)
    expect(index.query(query, 'interior')).toEqual(before)
    expect(index.revision).toBe(slab.revision)
    expect(() => (before as unknown as unknown[]).push({})).toThrow()
  })

  test('normalizes finite extreme and subnormal point coordinates without overflow or quantization', () => {
    for (const x of [Number.MAX_VALUE, Number.MIN_VALUE]) {
      const slab = createGeometrySlab('raw-pixel', identities())
      slab.appendPoint({ owner: 1, role: 'port', x: -x, y: 0 })
      slab.appendPoint({ owner: 2, role: 'port', x, y: 0 })
      const index = createSpatialIndex(slab)
      const band = rectangleFromEdges(-x, 0, 0, 0)
      expect(index.query(band, 'touching')).toEqual([{ kind: 'point', index: 0 }])
      expect(index.query(band, 'interior')).toEqual([])
    }
  })

  test('queries equal an independent brute-force model through geometry changes and rollback', () => {
    const item = fc.record({ x: fc.integer({ min: -1000, max: 1000 }), y: fc.integer({ min: -1000, max: 1000 }), width: fc.integer({ min: 0, max: 400 }), height: fc.integer({ min: 0, max: 400 }) })
    fc.assert(fc.property(fc.array(item, { maxLength: 80 }), fc.array(item, { minLength: 1, maxLength: 15 }), (items, queries) => {
      const slab = createGeometrySlab('raw-pixel', identities())
      const model: ReturnType<typeof rows> = { boxes: [], points: [], paths: [], ellipses: [] }
      const index = createSpatialIndex(slab)
      items.forEach((item, i) => {
        const box: BoxInput = { owner: i % 4, role: i % 2 ? 'group' : 'label', ...rectangleFromSize(item.x / 100, item.y / 100, item.width / 100, item.height / 100) }
        const point: PointInput = { owner: i % 4, role: 'route', x: item.x / 100, y: item.y / 100 }
        const path: PathInput = { owner: 3, pointStart: 0, pointCount: i + 1 }
        slab.appendBox(box); model.boxes.push(box)
        slab.appendPoint(point); model.points.push(point)
        slab.appendPath(path); model.paths.push(path)
        const ellipse: EllipseInput = { owner: i % 4, cx: item.x / 100, cy: item.y / 100, rx: item.width / 200, ry: item.height / 200 }
        slab.appendEllipse(ellipse); model.ellipses.push(ellipse)
      })
      const check = () => {
        for (const query of queries) for (const contact of ['interior', 'touching'] as const) {
          const band = rectangleFromSize(query.x / 100, query.y / 100, query.width / 100, query.height / 100)
          expect(index.query(band, contact)).toEqual(bruteForce(model, band, contact))
        }
      }
      check()
      const token = slab.checkpoint(), before = structuredClone(model)
      if (model.points.length) {
        const point: PointInput = { owner: 1, role: 'port', x: queries[0]!.x / 100, y: queries[0]!.y / 100 }
        slab.setPoint(0, point); model.points[0] = point
        const box: BoxInput = { owner: 1, role: 'marker', ...rectangleFromSize(point.x, point.y, 0, 0) }
        slab.setBox(0, box); model.boxes[0] = box
        const path: PathInput = { owner: 3, pointStart: 0, pointCount: 0 }
        slab.setPath(0, path); model.paths[0] = path
        const ellipse: EllipseInput = { owner: 1, cx: point.x, cy: point.y, rx: 0, ry: 0 }
        slab.setEllipse(0, ellipse); model.ellipses[0] = ellipse
      }
      check()
      slab.rollback(token)
      model.boxes = before.boxes; model.points = before.points; model.paths = before.paths; model.ellipses = before.ellipses
      check()
    }), fcParameters({ numRuns: 200 }))
  })
})

test('transaction traces match an ordinary row model through growth, nested commits and rollback', () => {
  const operation = fc.record({ kind: fc.constantFrom('box', 'point', 'path', 'set-box', 'set-point', 'set-path', 'ellipse', 'set-ellipse', 'begin', 'commit', 'rollback'), a: fc.integer({ min: 0, max: 50 }), x: fc.integer({ min: -500, max: 500 }), y: fc.integer({ min: -500, max: 500 }), width: fc.integer({ min: 0, max: 100 }), height: fc.integer({ min: 0, max: 100 }) })
  fc.assert(fc.property(fc.constantFrom<GeometryUnit>('layout-grid', 'raw-pixel', 'cell'), fc.array(operation, { maxLength: 150 }), (unit, operations) => {
    const slab = createGeometrySlab(unit, identities())
    let model: ReturnType<typeof rows> = { boxes: [], points: [], paths: [], ellipses: [] }
    const frames: Array<{ token: GeometryCheckpoint; rows: typeof model }> = []
    for (const op of operations) {
      const priorRevision = slab.revision, scale = unit === 'raw-pixel' ? 0.01 : 1
      const box: BoxInput = { owner: op.a % 4, role: op.a % 2 ? 'label' : 'node', ...rectangleFromEdges(op.x * scale, op.y * scale, (op.x + op.width) * scale, (op.y + op.height) * scale) }
      const ellipse: EllipseInput = { owner: op.a % 4, cx: op.x * scale, cy: op.y * scale, rx: op.width * scale, ry: op.height * scale }
      const point: PointInput = { owner: op.a % 4, role: op.a % 2 ? 'port' : 'route', x: op.x * scale, y: op.y * scale }
      const start = op.a % (model.points.length + 1), path: PathInput = { owner: 3, pointStart: start, pointCount: model.points.length - start }
      switch (op.kind) {
        case 'box': slab.appendBox(box); model.boxes.push(box); break
        case 'ellipse': slab.appendEllipse(ellipse); model.ellipses.push(ellipse); break
        case 'set-ellipse': if (model.ellipses.length) { const at = op.a % model.ellipses.length; slab.setEllipse(at, ellipse); model.ellipses[at] = ellipse } break
        case 'point': slab.appendPoint(point); model.points.push(point); break
        case 'path': slab.appendPath(path); model.paths.push(path); break
        case 'set-box': if (model.boxes.length) { const at = op.a % model.boxes.length; slab.setBox(at, box); model.boxes[at] = box } break
        case 'set-point': if (model.points.length) { const at = op.a % model.points.length; slab.setPoint(at, point); model.points[at] = point } break
        case 'set-path': if (model.paths.length) { const at = op.a % model.paths.length; slab.setPath(at, path); model.paths[at] = path } break
        case 'begin': frames.push({ token: slab.checkpoint(), rows: structuredClone(model) }); break
        case 'commit': if (frames.length) slab.commit(frames.pop()!.token); break
        case 'rollback': if (frames.length) { const frame = frames.pop()!; slab.rollback(frame.token); model = frame.rows } break
      }
      expect(rows(slab)).toEqual(model)
      expect(slab.revision).toBeGreaterThanOrEqual(priorRevision)
      expect(Array.from(slab.boxes.role)).toEqual(model.boxes.map(box => box.role))
    }
  }), fcParameters({ numRuns: 180 }))
})
