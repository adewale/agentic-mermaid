import { describe, expect, test } from 'bun:test'
import fc from 'fast-check'
import type { ElkNode } from 'elkjs'
import { elkLayoutSync } from '../elk-instance.ts'
import { formatSvgNumber } from '../shared/svg-number.ts'
import { fcParameters } from './helpers/fc-parameters.ts'

// Measured sizes carry long binary tails (glyph advances in 2048ths of an em,
// line heights of 1.3em). Positions ELK derives from them are sums of such
// sizes; significant-digit spelling is not closed under addition, so a written
// face could differ from the written sum of its box's fields.
const GRID = 128
const onGrid = (value: number): boolean => Number.isInteger(value * GRID)
const written = (value: number): number => Number(formatSvgNumber(value))

const measuredSize = fc.integer({ min: 1, max: 4000 }).chain(base => fc.constantFrom(0, 0.1, 0.35, 1 / 3, 0.3509765624996, 0.7).map(tail => base / 7 + tail))

type Leaf = { id: string; width: number; height: number }
function graphOf(leaves: Leaf[], grouped: boolean, direction: 'RIGHT' | 'DOWN', label: number): ElkNode {
  const edges = leaves.slice(1).map((leaf, index) => ({ id: `e${index}`, sources: [leaves[index]!.id], targets: [leaf.id], labels: [{ text: 'x', width: label, height: label / 2 }] }))
  const children = leaves.map(leaf => ({ ...leaf }))
  const options = { 'elk.algorithm': 'layered', 'elk.direction': direction, 'elk.edgeRouting': 'ORTHOGONAL', 'elk.padding': '[top=17.35,left=12.5,bottom=9.1,right=8]' }
  return grouped
    ? { id: 'root', layoutOptions: { ...options, 'elk.hierarchyHandling': 'INCLUDE_CHILDREN' }, children: [{ id: 'group', layoutOptions: options, children, edges }], edges: [] }
    : { id: 'root', layoutOptions: options, children, edges }
}

describe('ELK layout grid', () => {
  test('placed boxes and routes lie on the 1/128 grid, never narrower than their measured size, and their written faces are written sums', () => {
    fc.assert(fc.property(
      fc.array(fc.tuple(measuredSize, measuredSize), { minLength: 2, maxLength: 6 }),
      fc.boolean(), fc.constantFrom('RIGHT' as const, 'DOWN' as const), measuredSize,
      (sizes, grouped, direction, label) => {
        const leaves = sizes.map(([width, height], index) => ({ id: `n${index}`, width, height }))
        const placed = elkLayoutSync(graphOf(leaves, grouped, direction, label))
        const offset = grouped ? placed.children![0]! : { x: 0, y: 0 }
        const nodes = grouped ? placed.children![0]!.children! : placed.children!
        const edges = grouped ? placed.children![0]!.edges! : placed.edges!
        for (const value of [placed.width!, placed.height!, offset.x!, offset.y!]) expect(onGrid(value)).toBe(true)
        for (const [index, node] of nodes.entries()) {
          const measured = leaves[index]!
          // A fitted size covers its content by less than one 1/64 step, and its half is a grid value.
          expect(node.width! >= measured.width && node.width! - measured.width < 2 / GRID).toBe(true)
          expect(node.height! >= measured.height && node.height! - measured.height < 2 / GRID).toBe(true)
          for (const value of [node.x!, node.y!, node.width! / 2, node.height! / 2]) expect(onGrid(value)).toBe(true)
          const x = offset.x! + node.x!, y = offset.y! + node.y!
          expect(written(x + node.width!)).toBe(written(x) + written(node.width!))
          expect(written(y + node.height!)).toBe(written(y) + written(node.height!))
        }
        for (const edge of edges) {
          for (const section of edge.sections ?? []) for (const point of [section.startPoint, ...(section.bendPoints ?? []), section.endPoint]) {
            expect(onGrid(point.x) && onGrid(point.y)).toBe(true)
          }
          for (const caption of edge.labels ?? []) expect(onGrid(caption.x!) && onGrid(caption.y!) && onGrid(caption.width! / 2)).toBe(true)
        }
      },
    ), fcParameters({ numRuns: 40 }))
  })
})
