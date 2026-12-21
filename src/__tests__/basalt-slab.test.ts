import { describe, expect, test } from 'bun:test'
import fc from 'fast-check'
import type { BoxInput, GeometryCheckpoint, GeometryUnit, GeometryView, PathInput, PointInput } from '../basalt/core/geometry.ts'
import { createIdentityTable } from '../basalt/core/ids.ts'
import { createGeometrySlab } from '../basalt/core/slab.ts'
import { rectangleFromEdges, rectangleFromSize } from '../shared/rectangle.ts'
import { fcParameters } from './helpers/fc-parameters.ts'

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
  }
}

describe('Basalt identity and geometry ownership', () => {
  test('interns the semantic pair, preserving references and source ownership without overwrite', () => {
    const ids = identities()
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
    expect(rows(slab)).toEqual({ boxes: [], points: [{ owner: 1, role: 'port', x: 2, y: 3 }], paths: [] })
    expect(slab.revision).toBeGreaterThan(revision)
    expect(() => slab.rollback(outer)).toThrow()
    const noop = slab.checkpoint(), unchanged = slab.revision
    slab.setPoint(0, { owner: 1, role: 'port', x: 2, y: 3 })
    slab.rollback(noop)
    expect(slab.revision).toBe(unchanged)
  })
})

test('transaction traces match an ordinary row model through growth, nested commits and rollback', () => {
  const operation = fc.record({ kind: fc.constantFrom('box', 'point', 'path', 'set-box', 'set-point', 'set-path', 'begin', 'commit', 'rollback'), a: fc.integer({ min: 0, max: 50 }), x: fc.integer({ min: -500, max: 500 }), y: fc.integer({ min: -500, max: 500 }), width: fc.integer({ min: 0, max: 100 }), height: fc.integer({ min: 0, max: 100 }) })
  fc.assert(fc.property(fc.constantFrom<GeometryUnit>('layout-grid', 'raw-pixel', 'cell'), fc.array(operation, { maxLength: 150 }), (unit, operations) => {
    const slab = createGeometrySlab(unit, identities())
    let model: ReturnType<typeof rows> = { boxes: [], points: [], paths: [] }
    const frames: Array<{ token: GeometryCheckpoint; rows: typeof model }> = []
    for (const op of operations) {
      const priorRevision = slab.revision, scale = unit === 'raw-pixel' ? 0.01 : 1
      const box: BoxInput = { owner: op.a % 4, role: op.a % 2 ? 'label' : 'node', ...rectangleFromEdges(op.x * scale, op.y * scale, (op.x + op.width) * scale, (op.y + op.height) * scale) }
      const point: PointInput = { owner: op.a % 4, role: op.a % 2 ? 'port' : 'route', x: op.x * scale, y: op.y * scale }
      const start = op.a % (model.points.length + 1), path: PathInput = { owner: 3, pointStart: start, pointCount: model.points.length - start }
      switch (op.kind) {
        case 'box': slab.appendBox(box); model.boxes.push(box); break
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
