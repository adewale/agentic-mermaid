// ============================================================================
// Quadrant dense-cluster label placement (plan §Quadrant item 4, probe
// quad-20 class of inputs).
//
// Placement policy is a pure, deterministic function of point geometry:
//   1. the four near slots (right / left / below / above — unchanged from the
//      sparse-chart behavior, so sparse layouts do not move);
//   2. an offset ring and a deterministic outward spiral, connected to the
//      point by a leader line;
//   3. priority-based hiding as a last resort — source order wins, and the
//      hidden label is recorded on the positioned point (never silently
//      dropped from the model).
//
// Invariant gates (P5: snapshots pin, invariants judge):
//   - no two VISIBLE point-label boxes overlap;
//   - every visible label box stays inside the canvas;
//   - identical input → identical placement (byte determinism).
// ============================================================================

import { describe, it, expect } from 'bun:test'
import fc from 'fast-check'
import { fcParameters } from './helpers/fc-parameters.ts'
import { parseQuadrantChart } from '../quadrant/parser.ts'
import { layoutQuadrantChart } from '../quadrant/layout.ts'
import { resolveQuadrantVisualConfig } from '../quadrant/config.ts'
import { renderMermaidSVG } from '../index.ts'
import { toMermaidLines } from '../mermaid-source.ts'
import type { PositionedQuadrantChart } from '../quadrant/types.ts'
import { positionResolvedFamily } from '../positioning.ts'
import { resolveRenderRequestForExecution } from '../render-contract.ts'
import { officialDiagrams } from '../../eval/quality/real-diagrams.ts'

function layout(src: string, config?: Record<string, unknown>): PositionedQuadrantChart {
  const chart = parseQuadrantChart(toMermaidLines(src))
  return layoutQuadrantChart(chart, {}, resolveQuadrantVisualConfig(config ? { quadrantChart: config as never } : {}))
}

interface Box { x0: number; y0: number; x1: number; y1: number }
const overlaps = (a: Box, b: Box): boolean =>
  Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 0.5 && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 0.5

function visibleBoxes(positioned: PositionedQuadrantChart): Box[] {
  return positioned.points.filter(p => !p.labelHidden).map(p => {
    expect(p.labelBox).toBeDefined()
    return p.labelBox!
  })
}

function assertLabelInvariants(positioned: PositionedQuadrantChart): void {
  const boxes = visibleBoxes(positioned)
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      expect({ pair: [i, j], overlap: overlaps(boxes[i]!, boxes[j]!) }).toEqual({ pair: [i, j], overlap: false })
    }
  }
  for (const b of boxes) {
    expect(b.x0).toBeGreaterThanOrEqual(0)
    expect(b.y0).toBeGreaterThanOrEqual(0)
    expect(b.x1).toBeLessThanOrEqual(positioned.width)
    expect(b.y1).toBeLessThanOrEqual(positioned.height)
  }
}

describe('section captions keep their own space beside fixed data points', () => {
  for (const radius of [6, 22]) it(`keeps captions clear of centered points with radius ${radius}`, () => {
    const source = `quadrantChart
quadrant-1 Plan
quadrant-2 Do now
quadrant-3 Maybe
quadrant-4 Drop
Alpha: [0.25, 0.75] radius: ${radius}
Beta: [0.75, 0.75] radius: ${radius}
Gamma: [0.25, 0.25] radius: ${radius}
Delta: [0.75, 0.25] radius: ${radius}`
    const chart = layout(source)
    expect(chart.points.map(point => [point.nx, point.ny])).toEqual([[.25, .75], [.75, .75], [.25, .25], [.75, .25]])
    expect(chart.points.every(point => !point.labelHidden)).toBe(true)
    assertLabelInvariants(chart)
    for (const region of chart.regions) {
      const block = region.labelBlock!
      const box = { x0: region.labelX - block.width / 2, y0: region.labelY - block.height / 2, x1: region.labelX + block.width / 2, y1: region.labelY + block.height / 2 }
      expect(box.x0).toBeGreaterThanOrEqual(region.x)
      expect(box.x1).toBeLessThanOrEqual(region.x + region.width)
      expect(box.y0).toBeGreaterThanOrEqual(region.y)
      expect(box.y1).toBeLessThanOrEqual(region.y + region.height)
      for (const point of chart.points) {
        expect(overlaps(box, { x0: point.cx - point.radius, y0: point.cy - point.radius, x1: point.cx + point.radius, y1: point.cy + point.radius })).toBe(false)
        expect(overlaps(box, point.labelBox!)).toBe(false)
      }
    }
    expect(layout(source)).toEqual(chart)
    const svg = renderMermaidSVG(source)
    for (const text of ['Plan', 'Do now', 'Maybe', 'Drop', 'Alpha', 'Beta', 'Gamma', 'Delta']) expect(svg).toContain(text)
  })
})

// The quad-20 probe: 20 labeled points bunched into two clusters.
const QUAD20 = `quadrantChart
  title Feature priorities
  x-axis Low Effort --> High Effort
  y-axis Low Value --> High Value
  quadrant-1 Do now
  quadrant-2 Plan
  quadrant-3 Drop
  quadrant-4 Delegate
${Array.from({ length: 10 }, (_, i) => `  Cluster A item ${i}: [0.${20 + i}, 0.7${i}]`).join('\n')}
${Array.from({ length: 10 }, (_, i) => `  Cluster B item ${i}: [0.6${i}, 0.${25 + i}]`).join('\n')}`

describe('quad-20 dense cluster placement', () => {
  const positioned = layout(QUAD20)

  it('no two visible point-label boxes overlap', () => {
    assertLabelInvariants(positioned)
  })

  it('every label is either visible or explicitly recorded hidden — none lost', () => {
    expect(positioned.points.map(p => p.label)).toEqual([
      ...Array.from({ length: 10 }, (_, i) => `Cluster A item ${i}`),
      ...Array.from({ length: 10 }, (_, i) => `Cluster B item ${i}`),
    ])
    for (const p of positioned.points) {
      expect(Boolean(p.labelHidden) || p.labelBox !== undefined).toBe(true)
    }
  })

  it('placement is deterministic (two layouts byte-identical, two renders byte-identical)', () => {
    expect(JSON.stringify(layout(QUAD20))).toBe(JSON.stringify(positioned))
    expect(renderMermaidSVG(QUAD20)).toBe(renderMermaidSVG(QUAD20))
  })

  it('crowded labels get leader lines in the SVG rather than overprinting', () => {
    const svg = renderMermaidSVG(QUAD20)
    expect(svg).toContain('class="quadrant-leader"')
  })

  it('labels do not sit on top of foreign point circles', () => {
    const circles: Box[] = positioned.points.map(p => ({
      x0: p.cx - p.radius, y0: p.cy - p.radius, x1: p.cx + p.radius, y1: p.cy + p.radius,
    }))
    positioned.points.forEach((p, i) => {
      if (p.labelHidden || !p.labelBox) return
      circles.forEach((c, j) => {
        if (i === j) return
        expect({ label: p.label, circle: j, overlap: overlaps(p.labelBox!, c) })
          .toEqual({ label: p.label, circle: j, overlap: false })
      })
    })
  })
})

describe('priority-based hiding is a last resort with source-order priority', () => {
  // Ten identically-placed long-label points inside a deliberately tiny
  // canvas: no placement can show them all, so later points must yield.
  const cramped = 'quadrantChart\n' +
    Array.from({ length: 10 }, (_, i) => `  A very long overlapping label ${i}: [0.5, 0.5]`).join('\n')
  const positioned = layout(cramped, { chartWidth: 220, chartHeight: 220 })

  it('some labels hide rather than overlap', () => {
    assertLabelInvariants(positioned)
    expect(positioned.points.some(p => p.labelHidden)).toBe(true)
  })

  it('the first point in source order keeps its label', () => {
    // labelHidden is only ever set (true) when placement hides a label.
    expect(positioned.points[0]!.labelHidden).toBeUndefined()
    expect(positioned.points[0]!.labelBox).toBeDefined()
  })

  it('hidden labels drop only later source-order points (prefix keeps, suffix hides)', () => {
    const hiddenIdx = positioned.points.map((p, i) => (p.labelHidden ? i : -1)).filter(i => i >= 0)
    const visibleIdx = positioned.points.map((p, i) => (!p.labelHidden ? i : -1)).filter(i => i >= 0)
    expect(hiddenIdx.length).toBeGreaterThan(0)
    expect(visibleIdx.length).toBeGreaterThan(0)
    // Every hidden point comes after every visible one: no visible label follows a hidden one.
    expect(Math.min(...hiddenIdx)).toBeGreaterThan(Math.max(...visibleIdx))
  })
})

describe('sparse charts keep the historical near-slot placement', () => {
  // The point sits where the dividers cross, so its right-hand label slides
  // up just clear of the horizontal divider instead of being struck by it.
  it('a lone point keeps its right-hand label with no leader and no hiding', () => {
    const positioned = layout('quadrantChart\n  P: [0.5, 0.5]')
    const p = positioned.points[0]!
    expect(p.labelHidden).toBeUndefined()
    expect(p.leader).toBeUndefined()
    expect(p.labelAnchor).toBe('start')
    expect(p.labelX).toBeCloseTo(p.cx + p.radius + 4, 1)
    expect(p.labelBox!.y1).toBeLessThan(p.cy)
    expect(p.labelBox!.y1).toBeGreaterThan(p.cy - 4)
  })

  it('the classic 4-point campaign chart has no leaders, no hiding, and clean boxes', () => {
    const positioned = layout(`quadrantChart
      Campaign A: [0.3, 0.6]
      Campaign B: [0.45, 0.23]
      Campaign C: [0.57, 0.69]
      Campaign D: [0.78, 0.34]`)
    assertLabelInvariants(positioned)
    for (const p of positioned.points) {
      expect(p.labelHidden).toBeUndefined()
      expect(p.leader).toBeUndefined()
    }
  })
})

describe('label placement property: invariants hold for arbitrary point sets', () => {
  const labelArb = fc.stringMatching(/^[A-Za-z][A-Za-z0-9 ]{0,16}[A-Za-z0-9]$/)
  const coordArb = fc.integer({ min: 0, max: 100 }).map(n => n / 100)

  it('no visible overlap, in-canvas boxes, determinism', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.record({ label: labelArb, x: coordArb, y: coordArb }), {
          minLength: 1, maxLength: 25, selector: p => p.label,
        }),
        (points) => {
          const src = 'quadrantChart\n' + points.map(p => `  ${p.label}: [${p.x}, ${p.y}]`).join('\n')
          const positioned = layout(src)
          expect(positioned.points.map(p => [p.label, p.nx, p.ny])).toEqual(points.map(p => [p.label, p.x, p.y]))
          expect(positioned.points[0]!.labelHidden).toBeUndefined()
          expect(positioned.points[0]!.labelBox).toBeDefined()
          assertLabelInvariants(positioned)
          expect(JSON.stringify(layout(src))).toBe(JSON.stringify(positioned))
        },
      ),
      fcParameters({ numRuns: 40 }),
    )
  })
})

describe('large-chart filtering retains source-priority visible geometry', () => {
  it('adding duplicate point obstacles preserves every earlier label and leader across the large-chart threshold', () => {
    // Past the density cap, plot/canvas size is fixed. Appended points are
    // exact duplicate circles of P0: they add no new geometric obstacle to
    // earlier labels. Source-priority placement cannot revisit that prefix.
    // This compares the complete earlier geometry without copied coordinates
    // or a second copy of the candidate-placement/collision algorithm.
    const prefix = Array.from({ length: 127 }, (_, i) =>
      `P${i}: [${(.5 + (i % 3 - 1) / 1000).toFixed(3)}, ${(.5 + (Math.floor(i / 3) % 3 - 1) / 1000).toFixed(3)}] radius: ${[1, 6, 18][i % 3]}`)
    const source = 'quadrantChart\n' + prefix.join('\n')
    const before = layout(source)
    assertLabelInvariants(before)
    expect(before.points.some(point => point.leader !== undefined)).toBe(true)
    for (const additional of [1, 2]) {
      const appended = Array.from({ length: additional }, (_, i) => `Extra${i}: [0.499, 0.499] radius: 1`)
      const afterSource = source + '\n' + appended.join('\n')
      const after = layout(afterSource)
      expect(after.points).toHaveLength(127 + additional)
      expect(after.plot).toEqual(before.plot)
      expect([after.width, after.height]).toEqual([before.width, before.height])
      expect(after.points.slice(0, 127)).toEqual(before.points)
      assertLabelInvariants(after)
      const svg = renderMermaidSVG(afterSource)
      const leaders = [...svg.matchAll(/<line\b[^>]*\bclass="quadrant-leader"[^>]*>/g)].map(([element]) => {
        const number = (name: string) => Number(element.match(new RegExp(`\\b${name}="([^"]+)"`))![1])
        return { x1: number('x1'), y1: number('y1'), x2: number('x2'), y2: number('y2') }
      })
      expect(leaders).toEqual(after.points.flatMap(point => point.leader ? [point.leader] : []))
      expect([...svg.matchAll(/<text\b[^>]*\bclass="quadrant-point-label"[^>]*>/g)])
        .toHaveLength(after.points.filter(point => !point.labelHidden).length)
    }
  })
})

// Official quadrantChart.md#2 puts Campaign A (radius 12) on the bottom
// border at x 0.9: its label used to cross the border and run under the
// x-axis label "High Reach", Campaign B's crossed the right border, and
// "High Reach" was drawn over Campaign A's circle. Points stay at the
// author's coordinates; the labels move, and none hides.
describe('official quadrantChart.md#2: labels keep clear of the border, the axis labels and the points', () => {
  const source = officialDiagrams().find(d => d.id === 'official/quadrant:quadrantChart.md#2')!.source
  for (const style of [undefined, 'accessible-high-contrast']) it(`in the ${style ?? 'default'} look`, () => {
    const positioned = positionResolvedFamily('quadrant', resolveRenderRequestForExecution(source, style ? { style } : {}, 'svg')).positioned as PositionedQuadrantChart
    const { plot } = positioned
    // An axis label's glyphs: from one font size above its baseline to a
    // quarter below, across its width; y-axis labels are turned -90deg.
    const axisInk = positioned.axisLabels.map(axis => {
      const w = axis.block!.width, fs = axis.fontSize, from = axis.anchor === 'start' ? 0 : -w
      return { text: axis.text, box: axis.x < plot.x
        ? { x0: axis.x - fs, x1: axis.x + fs / 4, y0: axis.y - from - w, y1: axis.y - from }
        : { x0: axis.x + from, x1: axis.x + from + w, y0: axis.y - fs, y1: axis.y + fs / 4 } }
    })
    const circles = positioned.points.map(p => {
      const r = p.radius + (Number.parseFloat(p.strokeWidth ?? '1') || 1) / 2
      return { label: p.label, box: { x0: p.cx - r, y0: p.cy - r, x1: p.cx + r, y1: p.cy + r } }
    })
    const findings: string[] = []
    for (const axis of axisInk) for (const c of circles) if (overlaps(axis.box, c.box)) findings.push(`axis "${axis.text}" over point ${c.label}`)
    for (const p of positioned.points) {
      if (p.labelHidden) { findings.push(`${p.label} hidden`); continue }
      const b = p.labelBox!
      const inside = b.x0 > plot.x && b.y0 > plot.y && b.x1 < plot.x + plot.size && b.y1 < plot.y + plot.size
      const outside = b.x1 < plot.x || b.y1 < plot.y || b.x0 > plot.x + plot.size || b.y0 > plot.y + plot.size
      if (!inside && !outside) findings.push(`${p.label} crosses the border`)
      for (const axis of axisInk) if (overlaps(b, axis.box)) findings.push(`${p.label} over axis "${axis.text}"`)
      for (const c of circles) if (c.label !== p.label && overlaps(b, c.box)) findings.push(`${p.label} over point ${c.label}`)
    }
    expect(findings).toEqual([])
  })
})
