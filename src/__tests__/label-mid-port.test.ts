// A labelled edge into a mixed-label fan-in keeps its source mid-port.
//
// An edge label handed to ELK is sized as a layout element, so ELK reserves a
// cell for it and could displace the target node off the edge's port lane (the
// "warnings -> warnings line not using the mid-point port" report). The default
// path fixes this: the repro below is a mixed-label fan-in (A->B labelled, B2->B
// not), the co-rank centring squares the hub, and A->B converges as a symmetric
// dogleg whose exit is A's mid-port.

import { describe, test, expect } from 'bun:test'
import '../index.ts' // installs the built-in families and their Basalt layouts
import { graphLayout } from './helpers/placed-routes.ts'
import { formatSvgNumber } from '../shared/svg-number.ts'
import { resolveRenderStyle } from '../styles.ts'
import type { PositionedNode, PositionedEdge } from '../types.ts'

// Minimal reproduction: a label on A→B + a second feeder into B + an outflow
// from B. Remove any one and A→B is already mid-port.
const MIN = 'flowchart LR\n  A -->|x| B\n  B2 --> B\n  B --> C'

function abPortGap(): { portGap: number; straight: boolean } {
  const p = graphLayout(MIN).layout.positioned
  const A = p.nodes.find(n => n.id === 'A')!
  const ab = p.edges.find(e => e.source === 'A' && e.target === 'B')!
  expect(p.nodes.map(node => node.id).sort()).toEqual(['A', 'B', 'B2', 'C'])
  expect(p.edges.map(edge => [edge.source, edge.target, edge.label])).toEqual([['A', 'B', 'x'], ['B2', 'B', undefined], ['B', 'C', undefined]])
  expect(ab.labelBlock?.text).toBe('x')
  const center = ab.labelPosition!, text = ab.labelBlock!
  // Actual default label paint: 8px pill padding plus its 4px opaque halo.
  const label = { x0: center.x - text.width / 2 - 12, x1: center.x + text.width / 2 + 12,
    y0: center.y - text.height / 2 - 12, y1: center.y + text.height / 2 + 12 }
  const meets = (box: typeof label): boolean => Math.max(label.x0, box.x0) < Math.min(label.x1, box.x1)
    && Math.max(label.y0, box.y0) < Math.min(label.y1, box.y1)
  for (const node of p.nodes) expect(meets({ x0: node.x - 0.375, x1: node.x + node.width + 0.375,
    y0: node.y - 0.375, y1: node.y + node.height + 0.375 })).toBe(false)
  for (const edge of p.edges) {
    for (let index = 1; index < edge.points.length; index++) {
      const a = edge.points[index - 1]!, b = edge.points[index]!
      const x = Number(formatSvgNumber(a.x)) === Number(formatSvgNumber(b.x))
      const y = Number(formatSvgNumber(a.y)) === Number(formatSvgNumber(b.y))
      expect(x || y).toBe(true)
      if (edge !== ab) expect(meets({ x0: Math.min(a.x, b.x) - 0.5, x1: Math.max(a.x, b.x) + 0.5,
        y0: Math.min(a.y, b.y) - 0.5, y1: Math.max(a.y, b.y) + 0.5 })).toBe(false)
    }
    const served = edge.points.map(point => ({ x: Number(formatSvgNumber(point.x)), y: Number(formatSvgNumber(point.y)) }))
    const end = served.at(-1)!, before = served.findLast(point => point.x !== end.x || point.y !== end.y)!
    const ux = Math.sign(end.x - before.x), uy = Math.sign(end.y - before.y)
    expect((ux === 0) !== (uy === 0)).toBe(true)
    // Canonical 8×5 arrow geometry in its actual served cardinal orientation,
    // expanded by the resource's round 0.75px outline. No automatic face pin.
    const corners = [end, { x: end.x - 8 * ux - 2.5 * uy, y: end.y - 8 * uy + 2.5 * ux },
      { x: end.x - 8 * ux + 2.5 * uy, y: end.y - 8 * uy - 2.5 * ux }]
    expect(meets({ x0: Math.min(...corners.map(point => point.x)) - 0.375, x1: Math.max(...corners.map(point => point.x)) + 0.375,
      y0: Math.min(...corners.map(point => point.y)) - 0.375, y1: Math.max(...corners.map(point => point.y)) + 0.375 })).toBe(false)
  }
  return { portGap: Math.abs(Math.round(ab.points[0]!.y) - Math.round(A.y + A.height / 2)), straight: ab.points.length === 2 }
}

describe('labelled fan-in mid-port', () => {
  test('the labelled edge keeps its mid-port (symmetric fan-in dogleg)', () => {
    expect(abPortGap().portGap).toBeLessThanOrEqual(1)
  })
})
