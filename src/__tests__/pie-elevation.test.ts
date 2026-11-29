// ============================================================================
// Pie family elevation — on-slice percentage labels (upstream parity since
// 2020, mermaid-js/mermaid#1027), donut mode + legend position (upstream
// v11.16.0, PR #7760), pie config/themeVariables wire-or-warn, and the
// hue-spread palette at high slice counts.
//
// Upstream contract verified against mermaid.js.org/syntax/pie.html,
// packages/mermaid/src/diagrams/pie/pieRenderer.ts and config.schema.yaml:
//   - on-slice text: ((value/sum)*100).toFixed(0) + '%', placed at the arc
//     centroid of a zero-thickness arc at radius * textPosition (default 0.75)
//   - slices whose label would read "0%" carry no on-slice label (upstream
//     drops sub-1% slices entirely; we keep the wedge and only suppress the
//     label — divergence documented in docs/design/families/pie.md)
//   - pie config: textPosition (0..1), donutHole (0..0.9, invalid → 0),
//     legendPosition (top|bottom|left|right|center, default right),
//     highlightSlice (wired: static non-geometric emphasis — Option D)
//   - theme variables: pie1..pie12 fills (honored in SOURCE order — upstream
//     itself broke this, #5314), pieStrokeColor/pieStrokeWidth/pieOpacity on
//     slices, pieOuterStrokeWidth/pieOuterStrokeColor as the outer circle,
//     pieSectionTextSize/pieSectionTextColor on the on-slice labels
//
// These tests are the invariant gates that accompany the pie golden updates
// (P5: snapshots pin; invariants judge).
// ============================================================================

import { describe, it, expect } from 'bun:test'
import fc from 'fast-check'
import { fcParameters } from './helpers/fc-parameters.ts'
import { parsePieChart } from '../pie/parser.ts'
import {
  layoutPieChart,
  formatPiePercent,
  PIE_LEGEND_HIGHLIGHT_FONT_WEIGHT,
} from '../pie/layout.ts'
import type { PositionedPieChart } from '../pie/types.ts'
import { resolvePieVisualConfig, DEFAULT_PIE_VISUAL_CONFIG } from '../pie/config.ts'
import type { PieVisualConfig } from '../pie/config.ts'
import { pieSliceColors } from '../pie/palette.ts'
import { wcagContrastRatio, wcagCssContrastRatio } from '../shared/color-math.ts'
import { deltaEOK, minPairwiseDeltaEOK, apcaContrast } from '../shared/perceptual-color.ts'
import { renderMermaidSVG, renderMermaidASCII } from '../index.ts'
import { parseRegisteredMermaid as parseMermaid } from '../agent/parse.ts'
import { verifyMermaid } from '../agent/verify.ts'
import { measureSystemFontSafeTextWidth, measureTextWidth } from '../text-metrics.ts'
import { toMermaidLines } from '../mermaid-source.ts'
import { positionResolvedFamily } from '../positioning.ts'
import { resolveRenderRequestForExecution } from '../render-contract.ts'
import { samples } from '../../scripts/site/samples-data.ts'

/** How a slice label's glyph box (its measured width, 1.1 font sizes tall)
 * meets the drawn slices: a label in the disk keeps the default 1.5px slice
 * outline's width clear of every slice's straight edge and of the rim; a
 * label outside clears the disk and hangs on a leader. */
function labelCrossings(p: PositionedPieChart, label: NonNullable<PositionedPieChart['slices'][number]['pctLabel']>): string[] {
  const clear = 1.5
  const w = measureTextWidth(label.text, label.fontSize, 500), h = label.fontSize * 1.1
  const box = { x0: label.x - w / 2, y0: label.y - h / 2, x1: label.x + w / 2, y1: label.y + h / 2 }
  const distance = (x: number, y: number) => Math.hypot(Math.max(box.x0 - x, 0, x - box.x1), Math.max(box.y0 - y, 0, y - box.y1))
  const corners = [[box.x0, box.y0], [box.x1, box.y0], [box.x1, box.y1], [box.x0, box.y1]] as const
  if (distance(p.cx, p.cy) > p.radius) return label.leader ? [] : [`${label.text} off the disk without a leader`]
  if (corners.some(([x, y]) => Math.hypot(x - p.cx, y - p.cy) > p.radius - clear)) return [`${label.text} crosses the rim`]
  if (p.slices.length < 2) return []
  // Sample each straight edge from the centre to the rim.
  const crossed = p.slices.filter(s => Array.from({ length: 400 }, (_, k) => (k + 0.5) / 400 * p.radius).some(r =>
    distance(p.cx + r * Math.sin(s.startAngle), p.cy - r * Math.cos(s.startAngle)) < clear))
  return crossed.map(s => `${label.text} crosses the edge where ${s.label} starts`)
}

const LEGEND_FONT = { size: 13, weight: 500 }
const LEGEND_LINE_HEIGHT = LEGEND_FONT.size * 1.3

it('fractional legend typography preserves the accumulated absolute row origin', () => {
  const svg = renderMermaidSVG('---\nconfig:\n  pie:\n    legendPosition: bottom\n  themeVariables:\n    pieLegendTextSize: 13.05\n    pieTitleTextSize: 13.15\n---\npie title Title\n"A": 1\n"B": 2\n"C": 3')
  const swatches = [...svg.matchAll(/<rect\b[^>]*\bclass="pie-legend-swatch"[^>]*>/g)]
  expect(swatches).toHaveLength(3)
  // Reviewed pre-refactor geometry: adding a relative stack offset changes
  // this rounding boundary to 325.03 despite identical text and row heights.
  expect(swatches[2]![0].match(/\by="([^"]*)"/)?.[1]).toBe('325.02')
})

function layout(src: string, visual?: Partial<PieVisualConfig>): PositionedPieChart {
  return layoutPieChart(
    parsePieChart(toMermaidLines(src)),
    {},
    { ...DEFAULT_PIE_VISUAL_CONFIG, paletteOverrides: [], ...visual },
  )
}

/** The pie-15 probe fixture: many slices, long labels, sub-0.1% tails. */
const PIE15 = [
  'pie showData title Operational budget by team',
  '  "Infrastructure engineering" : 30',
  '  "Data platform" : 25',
  '  "Security & compliance" : 18',
  '  "Customer support tooling" : 12',
  '  "Mobile apps" : 9',
  '  "Web frontend" : 7',
  '  "Internal tools" : 5',
  '  "Machine learning research" : 4',
  '  "Developer productivity" : 3',
  '  "Quality assurance" : 2',
  '  "Site reliability" : 2',
  '  "Design systems" : 1',
  '  "Documentation" : 1',
  '  "Partnerships" : 0.5',
  '  "Miscellaneous" : 0.5',
].join('\n')

// ---------------------------------------------------------------------------
// Percentage formatting — one formatter per surface, both in ONE place
// ---------------------------------------------------------------------------

describe('pie percent formatting', () => {
  it('legend percent floors nonzero fractions at 0.1% — never "(0.0%)"', () => {
    expect(formatPiePercent(1 / 2501)).toBe('0.1%')
    expect(formatPiePercent(0.0001)).toBe('0.1%')
  })

  it('legend percent keeps zero at 0.0% and normal rounding elsewhere', () => {
    expect(formatPiePercent(0)).toBe('0.0%')
    expect(formatPiePercent(0.7942386831)).toBe('79.4%')
    expect(formatPiePercent(1)).toBe('100.0%')
  })

  it('a nonzero tiny slice renders "(0.1%)" in the SVG legend, not "(0.0%)"', () => {
    const svg = renderMermaidSVG('pie\n  "Big" : 2500\n  "Tiny" : 1')
    expect(svg).toContain('(0.1%)')
    expect(svg).toMatch(/data-label="Tiny"[^>]*data-percent="0\.1%"/)
    expect(svg).not.toContain('(0.0%)')
  })
})

// ---------------------------------------------------------------------------
// On-slice percentage labels (upstream #1027 parity)
// ---------------------------------------------------------------------------

describe('pie on-slice percentage labels', () => {
  const BASIC = 'pie title Pets adopted by volunteers\n  "Dogs" : 386\n  "Cats" : 85\n  "Rats" : 15'

  it('renders integer percentages in their wedge, or outside on a leader when they do not fit', () => {
    const svg = renderMermaidSVG(BASIC)
    for (const pct of ['79%', '17%', '3%']) expect(svg).toContain(`>${pct}<`)
    expect((svg.match(/class="pie-slice-label"/g) ?? []).length).toBe(3)
    const p = layout(BASIC)
    expect(p.slices.map(slice => slice.pctLabel?.leader !== undefined)).toEqual([false, false, true])
    expect((svg.match(/class="pie-slice-leader"/g) ?? []).length).toBe(1)
  })

  it('places labels at radius * textPosition along the slice mid-angle (default 0.75)', () => {
    const p = layout('pie\n  "A" : 1\n  "B" : 1')
    const a = p.slices[0]!.pctLabel!
    // First slice spans 0..π, mid-angle π/2 → straight right of center.
    expect(a.x).toBeCloseTo(p.cx + p.radius * 0.75, 1)
    expect(a.y).toBeCloseTo(p.cy, 1)
  })

  it('honors textPosition from the visual config (layout-level)', () => {
    const p = layout('pie\n  "A" : 1\n  "B" : 1', { textPosition: 0.5 })
    expect(p.slices[0]!.pctLabel!.x).toBeCloseTo(p.cx + p.radius * 0.5, 1)
  })

  it('honors textPosition from an init directive end to end', () => {
    const src = (tp: number) =>
      `%%{init: {"pie": {"textPosition": ${tp}}}}%%\npie\n  "A" : 1\n  "B" : 1`
    const at = (svg: string): number => {
      const m = /<text x="([\d.]+)" y="[\d.]+"[^>]*class="pie-slice-label"/.exec(svg)
      expect(m).not.toBeNull()
      return Number(m![1])
    }
    const near = at(renderMermaidSVG(src(0.3)))
    const far = at(renderMermaidSVG(src(0.9)))
    expect(far).toBeGreaterThan(near + 20)
  })

  it('moves a percentage that cannot fit its wedge outside the disk, without dropping data', () => {
    const p = layout('pie\n  "Tiny" : 1\n  "Large" : 99')
    const tiny = p.slices[0]!.pctLabel!
    expect(tiny.text).toBe('1%')
    expect(Math.hypot(tiny.x - p.cx, tiny.y - p.cy)).toBeGreaterThan(p.radius)
    expect(tiny.leader).toBeDefined()
    expect(p.slices[1]!.pctLabel?.text).toBe('99%')
    expect(p.slices).toHaveLength(2)
    expect(p.legend).toHaveLength(2)
  })

  it('suppresses the on-slice label for slices that would read "0%", keeps the wedge + legend row', () => {
    const svg = renderMermaidSVG('pie\n  "Big" : 2499\n  "Tiny" : 1')
    // Both wedges render; only the big slice is labeled on-slice.
    expect((svg.match(/class="pie-slice"/g) ?? []).length).toBe(2)
    expect((svg.match(/class="pie-slice-label"/g) ?? []).length).toBe(1)
    expect(svg).toContain('>100%<')
    expect(svg).toContain('Tiny')
  })

  it('property: emitted slice labels never overlap, never leave the canvas and cross no slice edge', () => {
    const valueArb = fc.oneof(
      fc.integer({ min: 1, max: 1000 }),
      fc.constantFrom(0.5, 1, 2, 500, 999),
    )
    fc.assert(
      fc.property(
        fc.array(valueArb, { minLength: 1, maxLength: 15 }),
        (values) => {
          const src = 'pie\n' + values.map((v, i) => `  "s${i}" : ${v}`).join('\n')
          const p = layout(src)
          const boxes = p.slices
            .filter(s => s.pctLabel)
            .map(s => {
              const l = s.pctLabel!
              const w = measureTextWidth(l.text, l.fontSize, 500)
              const h = l.fontSize * 1.1
              return { x0: l.x - w / 2, y0: l.y - h / 2, x1: l.x + w / 2, y1: l.y + h / 2 }
            })
          // Never off-canvas.
          for (const b of boxes) {
            expect(b.x0).toBeGreaterThanOrEqual(0)
            expect(b.y0).toBeGreaterThanOrEqual(0)
            expect(b.x1).toBeLessThanOrEqual(p.width)
            expect(b.y1).toBeLessThanOrEqual(p.height)
          }
          // Never overlapping (auditor tolerance: 1.5px interpenetration).
          for (let i = 0; i < boxes.length; i++) {
            for (let j = i + 1; j < boxes.length; j++) {
              const w = Math.min(boxes[i]!.x1, boxes[j]!.x1) - Math.max(boxes[i]!.x0, boxes[j]!.x0)
              const h = Math.min(boxes[i]!.y1, boxes[j]!.y1) - Math.max(boxes[i]!.y0, boxes[j]!.y0)
              expect(w <= 1.5 || h <= 1.5).toBe(true)
            }
          }
          // A label on the disk touches no slice edge; one off it clears the
          // disk and has a leader.
          p.slices.forEach((s, i) => {
            if (!s.pctLabel) return
            expect([i, labelCrossings(p, s.pctLabel)]).toEqual([i, []])
          })
          // The policy must not degenerate to "suppress everything": a
          // dominant slice always carries its label.
          const total = values.reduce((s, v) => s + v, 0)
          const maxIdx = values.indexOf(Math.max(...values))
          if (values[maxIdx]! / total >= 1 / 3) {
            expect(p.slices[maxIdx]!.pctLabel).toBeDefined()
          }
        },
      ),
      // [25, 500]: a 5% label drawn across both edges of its wedge.
      fcParameters({ numRuns: 80, examples: [[[25, 500]]] }),
    )
  })
})

// The Pie sample "Platform workload portfolio" (scripts/site/samples-data.ts)
// drew its 5% label across the edge between Support and Quality, and showed
// no label for Quality (3%) or Research (2%).
it('the Platform workload portfolio sample keeps every slice label off the other slices\' edges', () => {
  const source = samples.find(sample => sample.title === 'Pie: Platform Workload Portfolio')!.source
  for (const style of [undefined, 'accessible-high-contrast']) {
    const p = positionResolvedFamily('pie', resolveRenderRequestForExecution(source, style ? { style } : {}, 'svg')).positioned as PositionedPieChart
    expect(p.slices.map(s => s.pctLabel?.text)).toEqual(['24%', '18%', '14%', '11%', '9%', '8%', '6%', '5%', '3%', '2%'])
    expect(p.slices.flatMap(s => labelCrossings(p, s.pctLabel!))).toEqual([])
  }
})

// ---------------------------------------------------------------------------
// Donut mode (upstream v11.16.0, config `pie.donutHole`)
// ---------------------------------------------------------------------------

describe('pie donut mode', () => {
  it('resolves donutHole from config with the upstream clamp ((0, 0.9] else 0)', () => {
    expect(resolvePieVisualConfig({ pie: { donutHole: 0.5 } }).donutHole).toBe(0.5)
    expect(resolvePieVisualConfig({ pie: { donutHole: 0.95 } }).donutHole).toBe(0)
    expect(resolvePieVisualConfig({ pie: { donutHole: -0.2 } }).donutHole).toBe(0)
    expect(resolvePieVisualConfig({ pie: { donutHole: 'x' } }).donutHole).toBe(0)
    expect(resolvePieVisualConfig({}).donutHole).toBe(0)
  })

  it('lays out annular wedges: innerRadius = donutHole * radius, no center vertex', () => {
    const p = layout('pie\n  "A" : 2\n  "B" : 1', { donutHole: 0.5 })
    expect(p.innerRadius).toBeCloseTo(p.radius * 0.5, 3)
    for (const s of p.slices) {
      expect(s.path).not.toContain(`L ${p.cx} ${p.cy}`)
      // Annular wedge = outer arc + inner arc.
      expect((s.path.match(/A /g) ?? []).length).toBe(2)
    }
  })

  it('renders a ring for a single-slice donut (two subpaths)', () => {
    const p = layout('pie\n  "Only" : 5', { donutHole: 0.4 })
    expect((p.slices[0]!.path.match(/M /g) ?? []).length).toBe(2)
  })

  it('honors donutHole from an init directive end to end', () => {
    const svg = renderMermaidSVG('%%{init: {"pie": {"donutHole": 0.6}}}%%\npie\n  "A" : 2\n  "B" : 1')
    const paths = [...svg.matchAll(/<path class="pie-slice"[^>]*\sd="([^"]+)"/g)].map(m => m[1]!)
    expect(paths.length).toBe(2)
    for (const d of paths) expect((d.match(/A /g) ?? []).length).toBe(2)
  })

  it('keeps on-slice labels in donut mode (upstream keeps textPosition placement)', () => {
    const p = layout('pie\n  "A" : 1\n  "B" : 1', { donutHole: 0.3 })
    const a = p.slices[0]!.pctLabel!
    // First slice spans 0..π: the label sits at radius * 0.75 on its mid-angle,
    // exactly where a full pie puts it, not moved into the ring.
    expect({ x: a.x, y: a.y }).toEqual({ x: expect.closeTo(p.cx + p.radius * 0.75, 1), y: expect.closeTo(p.cy, 1) })
  })
})

// ---------------------------------------------------------------------------
// Legend position (upstream v11.16.0, config `pie.legendPosition`)
// ---------------------------------------------------------------------------

/** Bounding boxes of every rendered legend row (swatch + measured text). */
function legendBoxes(p: PositionedPieChart) {
  return p.legend.map(item => {
    // The layout's own display lines (value/percent riding on the last line).
    const lines = item.lines
    const textW = Math.max(...lines.map(l => measureTextWidth(l, LEGEND_FONT.size, LEGEND_FONT.weight)))
    const textH = lines.length * LEGEND_LINE_HEIGHT
    return {
      x0: item.x,
      y0: Math.min(item.y, item.textY - textH / 2),
      x1: item.textX + textW,
      y1: Math.max(item.y + item.swatchSize, item.textY + textH / 2),
    }
  })
}

describe('pie legend position', () => {
  it('resolves legendPosition with the upstream enum and default', () => {
    expect(resolvePieVisualConfig({}).legendPosition).toBe('right')
    expect(resolvePieVisualConfig({ pie: { legendPosition: 'left' } }).legendPosition).toBe('left')
    expect(resolvePieVisualConfig({ pie: { legendPosition: 'sideways' } }).legendPosition).toBe('right')
  })

  it('left: legend column sits fully left of the circle', () => {
    const p = layout(PIE15, { legendPosition: 'left' })
    for (const b of legendBoxes(p)) expect(b.x1).toBeLessThanOrEqual(p.cx - p.radius + 0.01)
  })

  it('top: legend block sits fully above the circle', () => {
    const p = layout(PIE15, { legendPosition: 'top' })
    for (const b of legendBoxes(p)) expect(b.y1).toBeLessThanOrEqual(p.cy - p.radius + 0.01)
  })

  it('bottom: legend block sits fully below the circle', () => {
    const p = layout(PIE15, { legendPosition: 'bottom' })
    for (const b of legendBoxes(p)) expect(b.y0).toBeGreaterThanOrEqual(p.cy + p.radius - 0.01)
  })

  it('center: legend block is centered on the circle center (donut-hole pairing)', () => {
    const p = layout('pie\n  "A" : 1\n  "B" : 1', { legendPosition: 'center', donutHole: 0.8 })
    const boxes = legendBoxes(p)
    const x0 = Math.min(...boxes.map(b => b.x0))
    const x1 = Math.max(...boxes.map(b => b.x1))
    const y0 = Math.min(...boxes.map(b => b.y0))
    const y1 = Math.max(...boxes.map(b => b.y1))
    expect((x0 + x1) / 2).toBeCloseTo(p.cx, 0)
    expect((y0 + y1) / 2).toBeCloseTo(p.cy, 0)
  })

  it('invariant: no legend row clips the canvas in ANY position (pie-15 probe)', () => {
    for (const pos of ['top', 'bottom', 'left', 'right', 'center'] as const) {
      const p = layout(PIE15, { legendPosition: pos })
      for (const b of legendBoxes(p)) {
        expect(b.x0).toBeGreaterThanOrEqual(0)
        expect(b.y0).toBeGreaterThanOrEqual(0)
        expect(b.x1).toBeLessThanOrEqual(p.width + 0.01)
        expect(b.y1).toBeLessThanOrEqual(p.height + 0.01)
      }
      // The circle itself stays on-canvas too.
      expect(p.cx - p.radius).toBeGreaterThanOrEqual(0)
      expect(p.cy - p.radius).toBeGreaterThanOrEqual(0)
      expect(p.cx + p.radius).toBeLessThanOrEqual(p.width)
      expect(p.cy + p.radius).toBeLessThanOrEqual(p.height)
    }
  })

  it('honors legendPosition from frontmatter end to end', () => {
    const src = '---\nconfig:\n  pie:\n    legendPosition: left\n---\npie\n  "A" : 1\n  "B" : 1'
    const svg = renderMermaidSVG(src)
    const swatchX = Number(/<rect class="pie-legend-swatch"[^>]*\sx="([\d.]+)"/.exec(svg)![1])
    const sliceD = /<path class="pie-slice"[^>]*\sd="M ([\d.]+)/.exec(svg)!
    expect(swatchX).toBeLessThan(Number(sliceD[1]))
  })
})

// ---------------------------------------------------------------------------
// Authored <br/> is literal Pie text, not a multiline legend instruction.
// ---------------------------------------------------------------------------

describe('pie literal br legend rows', () => {
  it('keeps literal <br/> labels in distinct rows without overprinting neighbors', () => {
    const p = layout('pie\n  "Alpha<br/>very long second line of text" : 30\n  "Beta" : 20\n  "Gamma<br/>row" : 10')
    const boxes = legendBoxes(p)
    for (let i = 0; i + 1 < boxes.length; i++) {
      expect(boxes[i]!.y1).toBeLessThanOrEqual(boxes[i + 1]!.y0 + 0.01)
    }
  })

  it('measures the whole literal <br/> label rather than treating it as two lines', () => {
    const oneLine = layout('pie\n  "aaaaaaaaaaaa" : 1')
    const twoLine = layout('pie\n  "aaaaaaaaaaaa<br/>bb" : 1')
    expect(twoLine.width).toBeGreaterThan(oneLine.width)
  })
})

// ---------------------------------------------------------------------------
// highlightSlice — Option D and the Section B family-owned-emphasis fixture:
// foreground border on the target + dimmed siblings, never a geometry change.
// Perception research
// (Skau & Kosara 2016, "Arcs, Angles, or Areas") shows arc length/area are the
// cues people actually read, and that changing a slice's radius or exploding it
// degrades reading — so emphasis must leave geometry exact. These gates fail if
// the old scale()-about-fill-box behaviour (or any future grow-radius/translate
// emphasis) returns.
// ---------------------------------------------------------------------------

describe('pie highlightSlice — Option D non-geometric emphasis', () => {
  const donut = (hl: string | null) => `---
config:
  pie:${hl ? `\n    highlightSlice: ${hl}` : ''}
    donutHole: 0.2
  themeVariables:
    pieOuterStrokeWidth: "5px"
---
pie showData
  title Key elements in Product X
  "Calcium" : 42.96
  "Potassium" : 50.05
  "Magnesium" : 10.01
  "Iron" : 5`

  const slicePaths = (svg: string): string[] =>
    [...svg.matchAll(/<path class="pie-slice[^"]*"[^>]*\sd="([^"]*)"/g)].map(m => m[1]!)

  it('leaves every slice path byte-identical whether or not a slice is highlighted', () => {
    const plain = renderMermaidSVG(donut(null), { embedFontImport: false })
    const highlighted = renderMermaidSVG(donut('Potassium'), { embedFontImport: false })
    // Geometry is the encoding people read (arc length/area); emphasis must not touch it.
    expect(slicePaths(highlighted)).toEqual(slicePaths(plain))
    expect(slicePaths(highlighted).length).toBe(4)
  })

  it('never emits a CSS transform on slices (guards the old scale-about-fill-box bug)', () => {
    const svg = renderMermaidSVG(donut('Potassium'), { embedFontImport: false })
    expect(svg).not.toContain('scale(1.05)')
    expect(svg).not.toContain('transform-box')
    expect(svg).not.toContain('transform-origin')
  })

  it('emphasises the target with a foreground border and dims the rest', () => {
    const svg = renderMermaidSVG(donut('Potassium'), { embedFontImport: false })
    // heavier foreground border on the highlighted slice (shape cue, not colour-only);
    // the `var(--fg)` origin is resolved to a concrete theme colour at render time.
    expect(svg).toMatch(/<path class="pie-slice highlighted"[^>]* stroke="[^"]+" stroke-width="2\.5" opacity="1" /)
    // a dim tier applied to the non-highlighted slices
    expect(svg).toMatch(/class="pie-slice pie-dim"/)
    // the highlighted legend row is bold; only non-text swatches are dimmed.
    expect(svg).toMatch(/class="pie-legend-text" [^>]*font-weight="700"/)
    expect(svg).toMatch(/class="pie-legend-swatch pie-dim"/)
    expect(svg).not.toContain('class="pie-legend-text pie-dim"')
    expect(svg).not.toContain('class="pie-slice-label pie-dim"')
  })

  it('keeps meaningful text at full contrast while graphical siblings dim', () => {
    const svg = renderMermaidSVG(donut('Potassium'), { embedFontImport: false })
    // The legend ink each row is painted with, against the page it sits on.
    const legendInk = svg.match(/<text [^>]*class="pie-legend-text"[^>]* fill="(#[0-9A-Fa-f]{3,8})"/)?.[1]
    const page = svg.match(/<svg [^>]*style="[^"]*background:(#[0-9A-Fa-f]{3,8})/)?.[1]
    if (legendInk === undefined || page === undefined) throw new Error('fixture must expose the legend ink and page background')
    expect(wcagCssContrastRatio(legendInk, page)).toBeGreaterThanOrEqual(4.5)
    expect(svg).not.toMatch(/<(?:text|tspan)[^>]*\bopacity="0\.4"/)
    expect(svg).not.toMatch(/class="pie-(?:legend-text|slice-label)[^"]*pie-dim/)
    const dimmedSliceFill = svg.match(/class="pie-slice pie-dim"[^>]*fill="([^"]+)"/)?.[1]
    const dimmedLabelFill = svg.match(/class="pie-slice-label"[^>]*fill="([^"]+)"/)?.[1]
    if (dimmedSliceFill === undefined || dimmedLabelFill === undefined) {
      throw new Error('highlight fixture must expose a dimmed slice and percentage label')
    }
    // 0.4 opacity is 0x66 in eight-digit hex. Check the actual label ink
    // against the wedge after it is composited over the default page.
    expect(wcagCssContrastRatio(dimmedLabelFill, `${dimmedSliceFill}66`, '#FFFFFF'))
      .toBeGreaterThanOrEqual(4.5)
  })

  it('keeps highlight and legend dimming independent from pieOpacity', () => {
    const src = donut('Potassium').replace(
      'pieOuterStrokeWidth: "5px"',
      'pieOuterStrokeWidth: "5px"\n    pieOpacity: 0.5',
    )
    const svg = renderMermaidSVG(src, { embedFontImport: false })
    expect(svg).toMatch(/<path class="pie-slice highlighted"[^>]* stroke-width="2\.5" opacity="1" /)
    const dimmedSlices = svg.match(/<path class="pie-slice pie-dim"[^>]*>/g) ?? []
    expect(dimmedSlices).toHaveLength(3)
    for (const slice of dimmedSlices) expect(slice).toContain(' opacity="0.2" ')
    const dimmedSwatches = svg.match(/<rect class="pie-legend-swatch pie-dim"[^>]*>/g) ?? []
    expect(dimmedSwatches).toHaveLength(3)
    for (const swatch of dimmedSwatches) expect(swatch).toContain(' opacity="0.4" ')
  })

  it('preserves the semantic highlight border in styled backends', () => {
    for (const style of ['hand-drawn', 'watercolor'] as const) {
      const svg = renderMermaidSVG(donut('Potassium'), { style, embedFontImport: false })
      const fg = svg.match(/--fg:\s*([^;]+)/)?.[1]
      if (fg === undefined) throw new Error(`${style} output is missing the foreground token`)
      const carrier = svg.indexOf('data-id="slice:Potassium"')
      expect(carrier).toBeGreaterThan(-1)
      // Styled backends redraw semantic paint immediately after the crisp
      // carrier. Their style-specific scale differs, but the outline must use
      // the foreground colour, full opacity, and a width above the base 2.7px.
      const redraw = svg.slice(carrier).match(/\/>\n(<path[^>]+>)/)?.[1]
      expect(redraw).toContain(`stroke="${fg}"`)
      expect(redraw).toContain('stroke-opacity="1"')
      expect(Number(redraw?.match(/stroke-width="([^"]+)"/)?.[1])).toBeGreaterThan(2.7)
    }
  })

  it('measures bold and ordinary legend rows with the fallback-safe glyph estimator', () => {
    const label = 'W'.repeat(48)
    const source = `pie showData\n  "${label}" : 2\n  "Other" : 1`
    for (const [visual, weight] of [
      [{ highlightSlice: label }, PIE_LEGEND_HIGHLIGHT_FONT_WEIGHT],
      [{}, LEGEND_FONT.weight],
    ] as const) {
      const chart = layout(source, visual)
      const item = chart.legend[0]!
      const renderedTextWidth = Math.max(...item.lines.map(line =>
        measureSystemFontSafeTextWidth(line, LEGEND_FONT.size, weight)))
      expect(item.textX + renderedTextWidth).toBeLessThanOrEqual(chart.width + 0.01)
      const expectedMargin = weight === PIE_LEGEND_HIGHLIGHT_FONT_WEIGHT
        ? renderedTextWidth * 0.09 + 23.99
        : 23.99
      expect(chart.width - item.textX - renderedTextWidth).toBeGreaterThanOrEqual(expectedMargin)
    }
  })

  it('reserves the rendered role typography so a styled legend cannot clip', () => {
    const source = `---\nconfig:\n  pie:\n    highlightSlice: Pro\n---\npie title Plans\n  "Free" : 60\n  "Pro" : 30\n  "Enterprise" : 10`
    const svg = renderMermaidSVG(source, {
      style: { roles: { node: { fontSize: 16, fontWeight: 800, letterSpacing: 2, textTransform: 'uppercase' } } },
      embedFontImport: false,
    })
    const width = Number(svg.match(/viewBox="0 0 ([\d.]+)/)?.[1])
    const legendText = [...svg.matchAll(/<text ([^>]*class="pie-legend-text"[^>]*)>([\s\S]*?)<\/text>/g)]
    expect(legendText).toHaveLength(3)
    for (const [, attributes, markup] of legendText) {
      const text = markup!.replace(/<[^>]*>/g, '')
      const x = Number(attributes!.match(/\bx="([\d.]+)"/)?.[1])
      const fontSize = Number(attributes!.match(/font-size="([\d.]+)"/)?.[1])
      const fontWeight = Number(attributes!.match(/font-weight="([\d.]+)"/)?.[1])
      expect(text).toBe(text!.toUpperCase())
      const tracking = Math.max(0, Array.from(text!).length - 1) * 2
      const right = x + measureSystemFontSafeTextWidth(text!, fontSize, fontWeight) + tracking
      expect(right, text).toBeLessThanOrEqual(width - 24 + 0.01)
    }
  })

  it('dims nothing when the highlight target matches no slice', () => {
    const svg = renderMermaidSVG(donut('Nonexistent'), { embedFontImport: false })
    expect(svg).not.toMatch(/class="[^"]*pie-dim/)
    expect(svg).not.toContain('class="pie-slice highlighted"')
  })

  it('treats the reserved hover value as interaction mode, not a literal slice label', () => {
    const src = `---
config:
  pie:
    highlightSlice: hover
---
pie showData
  "hover" : 2
  "Other" : 1`
    const svg = renderMermaidSVG(src, { embedFontImport: false })
    expect((svg.match(/class="pie-slice highlighted-on-hover"/g) ?? []).length).toBe(2)
    expect((svg.match(/class="pie-slice-hover-target"/g) ?? []).length).toBe(2)
    expect((svg.match(/class="pie-slice-group"/g) ?? []).length).toBe(2)
    expect(svg).toContain('.pie-slice-group:hover > .pie-slice-hover-target')
    expect(svg).not.toContain('<title>')
    expect(svg).not.toContain('.pie-tip')
    expect(svg).not.toContain('class="pie-slice highlighted"')
    expect(svg).not.toMatch(/class="[^"]*pie-dim/)
    expect(svg).not.toContain('font-weight="700"')
    expect(renderMermaidASCII(src, { useAscii: true })).toBe(
      renderMermaidASCII('pie showData\n  "hover" : 2\n  "Other" : 1', { useAscii: true }),
    )
  })
})

// ---------------------------------------------------------------------------
// Config wire-or-warn (plan §Pie item 1; INEFFECTIVE_CONFIG reuse, no new code)
// ---------------------------------------------------------------------------

describe('pie config wire-or-warn', () => {
  it('clamps textPosition to [0,1] with upstream default 0.75', () => {
    expect(resolvePieVisualConfig({}).textPosition).toBe(0.75)
    expect(resolvePieVisualConfig({ pie: { textPosition: 0.4 } }).textPosition).toBe(0.4)
    expect(resolvePieVisualConfig({ pie: { textPosition: 1.4 } }).textPosition).toBe(0.75)
    expect(resolvePieVisualConfig({ pie: { textPosition: -1 } }).textPosition).toBe(0.75)
  })

  it('unwired pie config fields carry INEFFECTIVE_CONFIG; wired fields stay silent', () => {
    const parsed = parseMermaid('%%{init: {"pie": {"highlightSlice": "hover", "textPosition": 0.5, "donutHole": 0.3, "unknownField": true}}}%%\npie\n  "A" : 1')
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const verify = verifyMermaid(parsed.value)
    expect(verify.ok).toBe(true)
    const fields = verify.warnings.filter(w => w.code === 'INEFFECTIVE_CONFIG').map(w => (w as { field: string }).field)
    expect(fields).toEqual(['pie.unknownField'])
    expect(renderMermaidSVG('%%{init: {"pie": {"highlightSlice": "A"}}}%%\npie\n  "A" : 1')).toContain('class="pie-slice highlighted"')
  })

  it('documented pie text, palette, and stroke variables are wired and stay silent', () => {
    const parsed = parseMermaid('%%{init: {"themeVariables": {"pieTitleTextSize": "30px", "pie1": "#ff0000", "pieStrokeColor": "#000000"}}}%%\npie\n  "A" : 1')
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const verify = verifyMermaid(parsed.value)
    const fields = verify.warnings.filter(w => w.code === 'INEFFECTIVE_CONFIG').map(w => (w as { field: string }).field)
    expect(fields).toEqual([])
    expect(renderMermaidSVG('%%{init: {"themeVariables": {"pieTitleTextSize": "30px"}}}%%\npie title T\n  "A" : 1')).toContain('font-size="30"')
  })

  it('a config-free pie stays lint-free', () => {
    const parsed = parseMermaid('pie\n  "A" : 1\n  "B" : 2')
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(verifyMermaid(parsed.value).warnings.filter(w => w.code === 'INEFFECTIVE_CONFIG')).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// pie1..pie12 theme variables — honored in SOURCE order (fixes upstream #5314)
// ---------------------------------------------------------------------------

describe('pie color injection defenses', () => {
  const chart = 'pie\n  "A" : 1\n  "B" : 2'
  const renderWith = (field: string, value: string) => renderMermaidSVG(
    `%%{init: ${JSON.stringify({ themeVariables: { [field]: value } })}}%%\n${chart}`,
  )

  it('rejects attribute and stylesheet escape payloads on every color sink', () => {
    const payloads = ['red" onmouseover="alert(1)', '</style><script>alert(1)</script><style>', 'url(https://example.invalid/x)', 'red;stroke:black', 'red{fill:black}']
    for (const field of ['pie1', 'pieStrokeColor', 'pieOuterStrokeColor', 'pieSectionTextColor']) {
      for (const payload of payloads) {
        expect(() => renderWith(field, payload)).toThrow(`themeVariables.${field}: ${JSON.stringify(payload)} is not a CSS color`)
      }
    }
  })

  it('keeps explicitly supported concrete and functional colors', () => {
    for (const color of ['#abc', '#112233', 'rebeccapurple', 'rgb(1, 2, 3)', 'hsl(120 100% 50% / 0.5)', 'color-mix(in srgb, red 20%, blue)']) {
      expect(resolvePieVisualConfig({ themeVariables: { pie1: color } }).paletteOverrides[0]).toBe(color)
    }
  })
})

describe('pie1..pie12 theme variables', () => {
  const THEMED = [
    '---',
    'config:',
    '  themeVariables:',
    '    pie1: "#111111"',
    '    pie2: "#222222"',
    '    pie3: "#333333"',
    '---',
    'pie',
    '  "Small" : 10',
    '  "Large" : 90',
    '  "Medium" : 50',
  ].join('\n')

  it('assigns pieN to the Nth slice in SOURCE order, not value order', () => {
    const svg = renderMermaidSVG(THEMED)
    const fills = [...svg.matchAll(/<path class="pie-slice"[^>]*fill="([^"]+)"/g)].map(m => m[1])
    expect(fills).toEqual(['#111111', '#222222', '#333333'])
  })

  it('legend swatches use the same source-order fills', () => {
    const svg = renderMermaidSVG(THEMED)
    const fills = [...svg.matchAll(/<rect class="pie-legend-swatch"[^>]*fill="([^"]+)"/g)].map(m => m[1])
    expect(fills).toEqual(['#111111', '#222222', '#333333'])
  })

  it('cycles pieN past twelve slices (slice 13 gets pie1)', () => {
    const entries = Array.from({ length: 13 }, (_u, i) => `  "s${i}" : 1`).join('\n')
    const svg = renderMermaidSVG(`%%{init: {"themeVariables": {"pie1": "#123123"}}}%%\npie\n${entries}`)
    const fills = [...svg.matchAll(/<path class="pie-slice"[^>]*fill="([^"]+)"/g)].map(m => m[1])
    expect(fills[0]).toBe('#123123')
    expect(fills[12]).toBe('#123123')
  })
})

// ---------------------------------------------------------------------------
// Stroke / opacity / outer-circle theme variables
// ---------------------------------------------------------------------------

describe('pie stroke and opacity theme variables', () => {
  it('applies pieStrokeColor / pieStrokeWidth / pieOpacity to slices', () => {
    const svg = renderMermaidSVG('%%{init: {"themeVariables": {"pieStrokeColor": "#123456", "pieStrokeWidth": "3px", "pieOpacity": 0.7}}}%%\npie\n  "A" : 1\n  "B" : 2')
    const slices = svg.match(/<path class="pie-slice"[^>]*>/g) ?? []
    expect(slices).toHaveLength(2)
    for (const slice of slices) expect(slice).toMatch(/ stroke="#123456" stroke-width="3" opacity="0\.7" /)
  })

  it('slices carry no opacity unless pieOpacity is set (crisp default keeps goldens)', () => {
    const slices = renderMermaidSVG('pie\n  "A" : 1\n  "B" : 2').match(/<path class="pie-slice"[^>]*>/g) ?? []
    expect(slices).toHaveLength(2)
    for (const slice of slices) expect(slice).not.toContain('opacity')
  })

  it('draws the outer circle only when pieOuterStroke* is configured', () => {
    const plain = renderMermaidSVG('pie\n  "A" : 1\n  "B" : 2')
    expect(plain).not.toContain('pie-outer-circle')
    const svg = renderMermaidSVG('%%{init: {"themeVariables": {"pieOuterStrokeWidth": "3px", "pieOuterStrokeColor": "#654321"}}}%%\npie\n  "A" : 1\n  "B" : 2')
    const m = /<circle class="pie-outer-circle"[^>]*r="([\d.]+)"/.exec(svg)
    expect(m).not.toBeNull()
    // Upstream geometry: r = radius + outerStrokeWidth / 2.
    expect(Number(m![1])).toBeCloseTo(95 + 3 / 2, 1)
    expect(svg).toContain('#654321')
  })

  it('applies pieSectionTextSize / pieSectionTextColor to on-slice labels', () => {
    const svg = renderMermaidSVG('%%{init: {"themeVariables": {"pieSectionTextSize": "17px", "pieSectionTextColor": "#0000aa"}}}%%\npie\n  "A" : 1\n  "B" : 2')
    const label = /<text[^>]*class="pie-slice-label"[^>]*>/.exec(svg)?.[0] ?? ''
    expect(label).toContain('font-size="17"')
    expect(svg).toContain('#0000aa')
  })
})

// ---------------------------------------------------------------------------
// Hue-spread palette at high slice counts (plan §Pie item 4)
// ---------------------------------------------------------------------------

describe('pie high-count palette', () => {
  // Perceptual distinctness: two fills are distinguishable when their OKLCH
  // distance clears a JND-safe floor. This replaces the old HSL-hue proxy,
  // which mislabelled perceptually-distinct warm colors (an OKLCH orange vs
  // olive) as identical because HSL hue compresses in that region — the very
  // non-uniformity idea #1 moves the palette off of. 0.06 sits above the ~0.02
  // JND and above the 0.053 the pre-OKLCH HSL ladder degenerated to, so
  // reverting to the HSL ramp turns the rendered-palette tests below red. (The
  // palette itself is held to the stricter 0.10 floor at counts 7-24.)
  const DISTINCT_FLOOR = 0.06
  const distinguishable = (a: string, b: string): boolean => {
    const d = deltaEOK(a, b)
    return d !== null && d >= DISTINCT_FLOOR
  }

  it('enforces the minimum ΔE_OK collision floor across realistic slice counts (idea #2)', () => {
    // The old HSL two-tier ladder let the worst pair fall to ΔE_OK ≈ 0.053;
    // the OKLCH-constant-lightness sweep plus the ΔE floor keeps every pair
    // ≥ 0.10 on light and dark themes for realistic counts (up to two dozen).
    for (const count of [7, 12, 15, 24]) {
      for (const bg of ['#ffffff', '#1a1b26']) {
        const cols = pieSliceColors(count, { accent: '#3b82f6', bg })
        expect(minPairwiseDeltaEOK(cols)).toBeGreaterThanOrEqual(0.10)
      }
    }
  })

  it('degrades gracefully past the gamut limit — a 40-slice probe remains unique and visible', () => {
    // Past ~two dozen slices the sRGB gamut is exhausted, so the 0.10 ΔE target
    // can slip (a 40-slice pie is unreadable regardless). The invariants that
    // this representative count still exercises: no repeated color, and every
    // wedge clears both visibility floors. Uniqueness is best-effort in the
    // general >24 contract; visibility and linear runtime are hard.
    for (const bg of ['#ffffff', '#1a1b26']) {
      const cols = pieSliceColors(40, { accent: '#3b82f6', bg })
      expect(new Set(cols).size).toBe(40)
      for (const c of cols) {
        expect(wcagContrastRatio(c, bg)!).toBeGreaterThanOrEqual(1.25)
        expect(apcaContrast(c, bg)!).toBeGreaterThanOrEqual(15)
      }
    }
  })

  it('high-count wedges clear the APCA visibility floor, including on dark themes (idea #3)', () => {
    // WCAG is polarity-blind: the pre-APCA ladder shipped a wedge at APCA
    // |Lc| = 0 (invisible) on a dark theme while WCAG still read ~1.42. The
    // APCA floor forbids that regardless of polarity.
    const cases: Array<[string, string]> = [['#3b82f6', '#1a1b26'], ['#1a1b26', '#1a1b26'], ['#ffffff', '#ffffff']]
    for (const [accent, bg] of cases) {
      const cols = pieSliceColors(15, { accent, bg })
      for (const c of cols) expect(apcaContrast(c, bg)!).toBeGreaterThanOrEqual(15)
    }
  })

  it('every high-count color, including slice zero, keeps a visibility floor vs the background', () => {
    for (const bg of ['#ffffff', '#1a1b26']) {
      const equal = pieSliceColors(15, { accent: bg, bg })
      for (const c of equal) expect(wcagContrastRatio(c, bg)!).toBeGreaterThanOrEqual(1.25)
    }
  })

  it('small charts keep the existing same-family ladder (golden stability)', () => {
    const cols = pieSliceColors(3, { accent: '#3b82f6', bg: '#ffffff' })
    expect(cols[0]).toBe('#3b82f6')
    expect(cols[1]).toBe('#0d5ba5')
  })

  it('is deterministic', () => {
    expect(pieSliceColors(15, { accent: '#3b82f6', bg: '#ffffff' }))
      .toEqual(pieSliceColors(15, { accent: '#3b82f6', bg: '#ffffff' }))
  })

  it('pie1..pie12 overrides win over the derived palette at matching indices', () => {
    const overrides: Array<string | undefined> = []
    overrides[1] = '#abcdef'
    const cols = pieSliceColors(4, { accent: '#3b82f6', bg: '#ffffff', overrides })
    expect(cols[1]).toBe('#abcdef')
    expect(cols[0]).toBe('#3b82f6')
  })

  it('the SVG renderer uses the hue-spread palette at high counts (no near-identical wedges)', () => {
    const entries = Array.from({ length: 15 }, (_u, i) => `  "slice ${i}" : ${i + 1}`).join('\n')
    const svg = renderMermaidSVG(`pie\n${entries}`)
    const fills = [...svg.matchAll(/<path class="pie-slice"[^>]*fill="([^"]+)"/g)].map(m => m[1]!)
    expect(fills.length).toBe(15)
    for (let i = 0; i < fills.length; i++) {
      for (let j = i + 1; j < fills.length; j++) {
        if (!distinguishable(fills[i]!, fills[j]!)) {
          throw new Error(`rendered palette degenerates: ${i}:${fills[i]} vs ${j}:${fills[j]}`)
        }
      }
    }
  })

  it('the ASCII renderer shares the same palette (cross-format consistency)', () => {
    const entries = Array.from({ length: 15 }, (_u, i) => `  "slice ${i}" : ${i + 1}`).join('\n')
    const out = renderMermaidASCII(`pie\n${entries}`, { useAscii: true, colorMode: 'truecolor' })
    const seen = [...out.matchAll(/\x1b\[38;2;(\d+);(\d+);(\d+)m#+\x1b\[0m/g)]
      .map(m => '#' + [m[1], m[2], m[3]].map(v => Number(v).toString(16).padStart(2, '0')).join(''))
    const uniq = [...new Set(seen)]
    const svgColors = [...renderMermaidSVG(`pie\n${entries}`).matchAll(/<path class="pie-slice"[^>]*fill="([^"]+)"/g)].map(match => match[1]!)
    expect(seen).toEqual(svgColors)
    expect(uniq.length).toBe(15)
    for (let i = 0; i < uniq.length; i++) {
      for (let j = i + 1; j < uniq.length; j++) {
        if (!distinguishable(uniq[i]!, uniq[j]!)) {
          throw new Error(`ascii palette degenerates: ${uniq[i]} vs ${uniq[j]}`)
        }
      }
    }
  })
})

// ---------------------------------------------------------------------------
// Interactive tooltips (shared machinery with xychart)
// ---------------------------------------------------------------------------

describe('pie interactive tooltips', () => {
  const SRC = 'pie showData\n  "Dogs" : 386\n  "Cats" : 85\n  "Rats" : 15'

  it('interactive: true adds a hover group + <title> + tooltip per slice', () => {
    const svg = renderMermaidSVG(SRC, { interactive: true })
    expect((svg.match(/class="pie-slice-group"/g) ?? []).length).toBe(3)
    expect((svg.match(/<title>/g) ?? []).length).toBe(3)
    expect(svg).toContain('.pie-tip')
    expect(svg).toContain('Dogs: 386 (79.4%)')
  })

  it('uses the interactive hit target to drive hover emphasis', () => {
    const src = `---
config:
  pie:
    highlightSlice: hover
---
${SRC}`
    const svg = renderMermaidSVG(src, { interactive: true, embedFontImport: false })
    expect((svg.match(/class="pie-slice-hover-target"/g) ?? []).length).toBe(3)
    expect(svg).toContain('.pie-slice-group:hover > .pie-slice-hover-target')
    expect(svg).toMatch(/\.pie-slice-group:hover > \.pie-slice-hover-target \{ stroke: [^;]+; stroke-width: 2\.5; opacity: 1; \}/)
  })

  it('stays inert by default (no tooltip chrome in non-interactive output)', () => {
    const svg = renderMermaidSVG(SRC)
    expect(svg).not.toContain('pie-slice-group')
    expect(svg).not.toContain('<title>')
    expect(svg).not.toContain('.pie-tip')
  })
})
