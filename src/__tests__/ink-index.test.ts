import { expect, test } from 'bun:test'
import { createInkIndex } from '../shared/ink-index.ts'
import { rectangleFromEdges, type Rectangle } from '../shared/rectangle.ts'

test('ink queries preserve strict intersections through mixed axes, ties and reversed input', () => {
  const rows = Array.from({ length: 97 }, (_, id) => ({ id, ...rectangleFromEdges(id % 11 * 7, Math.floor(id / 11) * 13, id % 11 * 7 + 5 + id % 3, Math.floor(id / 11) * 13 + 8) }))
  const queries: Rectangle[] = rows.flatMap(row => [
    rectangleFromEdges(row.x, row.y, row.right, row.bottom),
    rectangleFromEdges(row.right, row.y, row.right, row.bottom),
    rectangleFromEdges(row.x, row.bottom, row.right, row.bottom),
    rectangleFromEdges(row.x - 30, row.y - 2, row.right + 30, row.bottom + 2),
  ])
  const overlaps = (low: number, high: number, start: number, end: number) => low === high ? start < low && low < end : Math.max(low, start) < Math.min(high, end)
  for (const input of [rows, rows.toReversed()]) {
    const original = structuredClone(input)
    const query = createInkIndex(input, row => row, () => {}, queries.length)
    for (const box of queries) {
      // Zero-width/height queries are segment/point probes: their coordinates
      // must be strictly inside the indexed bounds in that dimension.
      const expected = rows.filter(row => overlaps(box.x, box.right, row.x, row.right) && overlaps(box.y, box.bottom, row.y, row.bottom))
      expect(query(box).map(row => row.id).sort((a, b) => a - b)).toEqual(expected.map(row => row.id).sort((a, b) => a - b))
    }
    expect(input).toEqual(original)
  }
})
