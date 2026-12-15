// Gantt layout tests (docs/design/families/gantt.md §Test tiers, layout row):
// bars stay in the plot area; labels stay in the label column; compact rows
// do not overlap; `vert` consumes no task row; topAxis geometry; bounded
// tick generation with a too-fine explicit tickInterval.

import { describe, test, expect } from 'bun:test'
// resolveRenderRequest needs the built-in family resolver; install it here so
// this file does not depend on another test file having imported it first.
import '../agent/families.ts'
import { parseGanttModel, applyGanttFrontmatterConfig } from '../gantt/parser.ts'
import { resolveGanttSchedule } from '../gantt/schedule.ts'
import { layoutGantt, resolveTicks, GANTT_MAX_TICKS, packCompactLanes } from '../gantt/layout.ts'
import type { EpochMs } from '../gantt/types.ts'
import { normalizeMermaidSource } from '../mermaid-source.ts'
import { renderMermaidSVG } from '../index.ts'
import { extractOfficialCorpus } from '../../eval/shared/official-fences.ts'
import { resolveRenderRequest, resolvedFamilyRenderContextOf } from '../render-contract.ts'
import { knownStyles } from '../scene/style-registry.ts'

function layoutOf(src: string, options: Parameters<typeof layoutGantt>[2] = {}) {
  const n = normalizeMermaidSource(src)
  const model = applyGanttFrontmatterConfig(parseGanttModel(n.lines), n.frontmatter)
  const schedule = resolveGanttSchedule(model)
  return { model, schedule, layout: layoutGantt(model, schedule, options) }
}

const BASIC = `gantt
  title Plan
  dateFormat YYYY-MM-DD
  section Alpha
    First :a1, 2024-01-01, 10d
    Second :a2, after a1, 5d
  section Beta
    Third :b1, 2024-01-04, 8d
`

describe('gantt layout — plot geometry', () => {
  test('bars stay inside the plot area; label column owns the left band', () => {
    const { layout } = layoutOf(BASIC)
    expect(layout.plot.x).toBeGreaterThanOrEqual(layout.labelColumnWidth)
    for (const bar of layout.bars) {
      expect(bar.x).toBeGreaterThanOrEqual(layout.plot.x)
      expect(bar.x + bar.w).toBeLessThanOrEqual(layout.plot.x + layout.plot.w + 0.01)
    }
  })

  test('transformed style typography expands labels, rows, and axis lanes before rendering', () => {
    const src = `gantt
      title quarterly shipping plan
      dateFormat YYYY-MM-DD
      axisFormat %b
      topAxis
      section shipping phase
        deliberately wide task label :a, 2024-01-01, 12d
        follow up review :b, after a, 7d
    `
    const base = layoutOf(src).layout
    const styledRequest = resolveRenderRequest(src, { style: 'accessible-high-contrast' }, 'layout')
    const styled = layoutOf(src, resolvedFamilyRenderContextOf(styledRequest)).layout

    expect(styled.labelColumnWidth).toBeGreaterThan(base.labelColumnWidth)
    expect(styled.plot.x).toBeGreaterThan(base.plot.x)
    expect(styled.plot.h).toBeGreaterThan(base.plot.h)
    expect(styled.height).toBeGreaterThan(base.height)
    expect(styled.rows[1]!.y - styled.rows[0]!.y).toBeGreaterThan(base.rows[1]!.y - base.rows[0]!.y)
  })

  test('section bands tile the plot vertically and own their rows', () => {
    const { layout } = layoutOf(BASIC)
    expect(layout.sections).toHaveLength(2)
    const [alpha, beta] = layout.sections
    expect(alpha!.label).toBe('Alpha')
    expect(beta!.label).toBe('Beta')
    expect(alpha!.y + alpha!.h).toBeLessThanOrEqual(beta!.y + 0.01)
    // Every bar lies inside its section band (the GROUP_BREACH analogue).
    for (const bar of layout.bars) {
      const band = layout.sections[bar.sectionIndex]!
      expect(bar.y).toBeGreaterThanOrEqual(band.y - 0.01)
      expect(bar.y + bar.h).toBeLessThanOrEqual(band.y + band.h + 0.01)
    }
  })

  test('rows never overlap in standard mode', () => {
    const { layout } = layoutOf(BASIC)
    const sorted = [...layout.rows].sort((a, b) => a.y - b.y)
    for (let i = 1; i < sorted.length; i++) {
      expect(sorted[i]!.y).toBeGreaterThanOrEqual(sorted[i - 1]!.y + sorted[i - 1]!.h)
    }
  })
})

describe('gantt layout — vert markers consume no row (mermaid PR #7284)', () => {
  test('a vert task produces a marker, not a row', () => {
    const withVert = layoutOf(`gantt
      dateFormat YYYY-MM-DD
      A :a, 2024-01-01, 5d
      Go live :vert, v1, 2024-01-03, 0d
      B :b, after a, 5d
    `)
    const without = layoutOf(`gantt
      dateFormat YYYY-MM-DD
      A :a, 2024-01-01, 5d
      B :b, after a, 5d
    `)
    expect(withVert.layout.rows).toHaveLength(without.layout.rows.length)
    expect(withVert.layout.bars).toHaveLength(2)
    expect(withVert.layout.verts).toHaveLength(1)
    expect(withVert.layout.verts[0]!.label).toBe('Go live')
    const v = withVert.layout.verts[0]!
    expect(v.x).toBeGreaterThanOrEqual(withVert.layout.plot.x)
    expect(v.x).toBeLessThanOrEqual(withVert.layout.plot.x + withVert.layout.plot.w)
  })
})

describe('gantt layout — compact mode (mermaid #7603)', () => {
  test('large compact sections reuse the lowest eligible lane, including touching intervals', () => {
    const intervals = [[0, 10], [0, 5], [10, 20], ...Array.from({ length: 30 }, (_, index) => [100 + index, 101 + index])]
    const tasks = intervals.map(([start, end]) => ({ start: start as EpochMs, end: end as EpochMs }))
    expect(packCompactLanes(tasks)).toEqual([0, 1, ...new Array(31).fill(0)])
  })
  test('dense sections retain first-fit lane order after growing and releasing lanes', () => {
    for (const count of [33, 65, 129]) {
      const intervals = [...Array.from({ length: count }, () => [0, 10]), [10, 20], [10, 15], [15, 25]]
      const tasks = intervals.map(([start, end]) => ({ start: start as EpochMs, end: end as EpochMs }))
      expect(packCompactLanes(tasks)).toEqual([...Array.from({ length: count }, (_, i) => i), 0, 1, 1])
    }
  })
  test('future nonfinite intervals preserve comparison-based lane reuse', () => {
    const intervals = [...Array.from({ length: 65 }, () => [0, 10]), [10, NaN], [Infinity, Infinity], [Infinity, Infinity]]
    const tasks = intervals.map(([start, end]) => ({ start: start as EpochMs, end: end as EpochMs }))
    expect(packCompactLanes(tasks)).toEqual([...Array.from({ length: 65 }, (_, i) => i), 0, 1, 1])
  })
  // Three tasks where 1 and 3 do not overlap (sharable lane) but 2 overlaps
  // both — naive single-row packing would overlap bars.
  const DENSE = `---
displayMode: compact
---
gantt
  dateFormat YYYY-MM-DD
  section S
    One :a, 2024-01-01, 5d
    Two :b, 2024-01-03, 6d
    Three :c, 2024-01-08, 4d
`

  test('compact packs non-overlapping tasks into shared rows without overlap', () => {
    const { layout } = layoutOf(DENSE)
    expect(layout.compact).toBe(true)
    // One+Three share a lane; Two gets its own → 2 rows, not 3.
    expect(layout.rows).toHaveLength(2)
    for (const row of layout.rows) {
      const bars = row.barIndexes.map(i => layout.bars[i]!).sort((x, y) => x.x - y.x)
      for (let i = 1; i < bars.length; i++) {
        expect(bars[i]!.x).toBeGreaterThanOrEqual(bars[i - 1]!.x + bars[i - 1]!.w - 0.01)
      }
    }
  })

  // What each task draws, read from the SVG: bar rects and milestone diamonds.
  function drawnTaskMarks(svg: string) {
    const number = (tag: string, name: string) => Number(tag.match(new RegExp(` ${name}="([^"]+)"`))![1])
    return [
      ...[...svg.matchAll(/<rect class="gantt-bar[^>]*>/g)].map(([tag]) => ({ x: number(tag, 'x'), y: number(tag, 'y'), w: number(tag, 'width'), h: number(tag, 'height') })),
      ...[...svg.matchAll(/<path class="gantt-milestone[^"]*"[^>]* d="M ([\d.]+) ([\d.]+) L ([\d.]+) [\d.]+ L [\d.]+ ([\d.]+) L ([\d.]+)/g)].map(m => {
        const [top, right, bottom, left] = [Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5])]
        return { x: left, y: top, w: right - left, h: bottom - top }
      }),
    ]
  }

  // Lanes share a row only when what their tasks draw is disjoint: a
  // milestone's diamond overhangs its instant by barHeight/2, so a milestone
  // that touches a bar in time still collides with it on the page (probe).
  test('compact lanes keep milestone diamonds off the bars they touch in time', () => {
    const svg = renderMermaidSVG(`---
displayMode: compact
---
gantt
  dateFormat YYYY-MM-DD
  section Release
    Build :a, 2024-01-01, 5d
    Ship :milestone, m1, 2024-01-06, 0d
    Run :b, 2024-01-06, 5d
`)
    const marks = drawnTaskMarks(svg)
    expect(marks.some(mark => mark.w === mark.h)).toBe(true) // a diamond was read
    const overlapping = marks.flatMap((a, i) => marks.slice(i + 1).filter(b => a.y < b.y + b.h && b.y < a.y + a.h && a.x < b.x + b.w - 0.01 && b.x < a.x + a.w - 0.01).map(b => [a, b]))
    expect(overlapping).toEqual([])
  })

  // A compact label sits beside its task, so it must clear what the task
  // draws (a milestone's diamond overhangs its instant), what its row
  // neighbours draw and their labels, in every look (looks with larger or
  // uppercased text leave less room beside a bar). Measured on the rendered
  // marks, not the layout records.
  const officialCompact = extractOfficialCorpus().find(fence => fence.id === 'gantt:official-syntax/gantt.md#7')!.source
  test.each([
    ['the official compact sampler', extractOfficialCorpus().find(fence => fence.id === 'gantt:official-syntax/gantt.md#10')!.source, undefined],
    ...['default', ...knownStyles()].map(style => [`the official compact example, ${style} look`, officialCompact, style === 'default' ? undefined : style] as const),
    ['milestones between bars', `---
displayMode: compact
---
gantt
  dateFormat YYYY-MM-DD
  section S
    Build :a, 2024-01-01, 5d
    Ship :milestone, m1, 2024-01-11, 0d
    Run :b, 2024-01-16, 5d
    Gate :milestone, m2, 2024-01-26, 0d
    Last :c, 2024-01-31, 3d
`, undefined],
  ])('compact task labels keep clear of every mark and label in their row: %s', (_case, source, style) => {
    const svg = renderMermaidSVG(source, style ? { style } : {})
    const number = (tag: string, name: string) => Number(tag.match(new RegExp(` ${name}="([^"]+)"`))![1])
    const marks = drawnTaskMarks(svg)
    const labels = [...svg.matchAll(/<text[^>]* class="gantt-task-label"[^>]*>([^<]*)/g)].map(([tag, text]) => {
      const x = number(tag, 'x')
      const w = number(tag, 'textLength')
      return { text, y: number(tag, 'y'), left: tag.includes('text-anchor="end"') ? x - w : x, right: tag.includes('text-anchor="end"') ? x : x + w }
    })
    expect(labels.length).toBeGreaterThan(2)
    if (source.includes('milestone,')) expect(marks.some(mark => mark.w === mark.h)).toBe(true) // a diamond was read
    const crowded = labels.flatMap(label => marks
      .filter(mark => label.y > mark.y && label.y < mark.y + mark.h)
      .filter(mark => label.right > mark.x - 4 && label.left < mark.x + mark.w + 4)
      .map(mark => ({ label: label.text, mark })))
    expect(crowded).toEqual([])
    const piled = labels.flatMap((a, i) => labels.slice(i + 1).filter(b => a.y === b.y && a.left < b.right && b.left < a.right).map(b => [a.text, b.text]))
    expect(piled).toEqual([])
  })

  test('standard mode keeps one row per task for the same source', () => {
    const { layout } = layoutOf(DENSE.replace('displayMode: compact', 'displayMode: normal'))
    expect(layout.compact).toBe(false)
    expect(layout.rows).toHaveLength(3)
  })
})

describe('gantt layout — axes and markers', () => {
  test('topAxis raises the plot to leave room for the top tick labels', () => {
    const base = layoutOf(BASIC)
    const top = layoutOf(BASIC.replace('dateFormat YYYY-MM-DD', 'dateFormat YYYY-MM-DD\n  topAxis'))
    expect(top.layout.topAxis).toBe(true)
    expect(top.layout.plot.y).toBeGreaterThan(base.layout.plot.y)
  })

  // upstream: mermaid-js/mermaid#1301 — gantt axis/bar overlap on long date ranges
  test('long-range axis labels stay clear of task bars (#1301)', () => {
    // Positions come from the rendered <text>/<rect> elements, not from copied
    // renderer offsets. A middle-baseline label spans y ± fontSize/2.
    const svg = renderMermaidSVG(`gantt
      title Multi-year roadmap
      dateFormat YYYY-MM-DD
      axisFormat %Y
      topAxis
      section Delivery
        Discover :a, 2016-01-01, 400d
        Build :b, after a, 520d
        Launch :c, after b, 180d
    `)
    const bars = [...svg.matchAll(/<rect class="gantt-bar[^"]*"[^>]* y="([\d.]+)"[^>]* height="([\d.]+)"/g)]
      .map(m => ({ top: Number(m[1]), bottom: Number(m[1]) + Number(m[2]) }))
    const barsTop = Math.min(...bars.map(b => b.top))
    const barsBottom = Math.max(...bars.map(b => b.bottom))
    const labels = [...svg.matchAll(/<text\b([^>]*class="gantt-axis-label"[^>]*)>([\s\S]*?)<\/text>/g)]
      .map(m => {
        const y = Number(m[1]!.match(/(?:^|\s)y="([\d.]+)"/)![1])
        const fontSize = Number(m[1]!.match(/font-size="([\d.]+)"/)![1])
        return { text: m[2]!.replace(/<[^>]*>/g, ''), top: y - fontSize / 2, bottom: y + fontSize / 2 }
      })
    const side = (l: (typeof labels)[number]) => l.bottom <= barsTop ? 'above' : l.top >= barsBottom ? 'below' : `overlaps bars: ${l.text}`

    expect(bars).toHaveLength(3)
    const sides = labels.map(side)
    // topAxis draws every year label on both sides of the bars, none on them.
    expect({ above: sides.filter(s => s === 'above').length > 1, below: sides.filter(s => s === 'below').length > 1, overlapping: sides.filter(s => s.startsWith('overlaps')) })
      .toEqual({ above: true, below: true, overlapping: [] })
  })

  // Every axis label clears the labels beside it, in every look: a look with
  // larger or bolder type, or more ticks than the plot's width holds, draws
  // fewer ticks rather than printing one label over the next. Measured on the
  // rendered <text> (x is the label's center, textLength its drawn advance).
  const officialSampler = extractOfficialCorpus().find(fence => fence.id === 'gantt:official-syntax/gantt.md#10')!.source
  test.each([
    ...['default', ...knownStyles()].map(style => [`the official sampler's yearly axis, ${style} look`, officialSampler, style === 'default' ? undefined : style] as const),
    ['a daily tickInterval over a quarter', `gantt
      dateFormat YYYY-MM-DD
      tickInterval 1day
      axisFormat %Y-%m-%d
      topAxis
      A :a, 2024-01-01, 90d
    `, undefined],
  ])('axis tick labels clear their neighbours: %s', (_case, source, style) => {
    const svg = renderMermaidSVG(source, style ? { style } : {})
    const number = (tag: string, name: string) => Number(tag.match(new RegExp(` ${name}="([^"]+)"`))![1])
    const axes = new Map<number, Array<{ text: string; left: number; right: number }>>()
    for (const [tag, text] of svg.matchAll(/<text[^>]* class="gantt-axis-label"[^>]*>([^<]*)/g)) {
      expect(tag).toContain('text-anchor="middle"')
      const x = number(tag, 'x'), half = number(tag, 'textLength') / 2
      axes.set(number(tag, 'y'), [...axes.get(number(tag, 'y')) ?? [], { text: text!, left: x - half, right: x + half }])
    }
    const tickAxes = [...axes.values()].filter(labels => labels.length > 1)
    expect(tickAxes).toHaveLength(2) // the top and bottom axes; a vert label draws alone
    const crowded = tickAxes.flatMap(labels => labels.sort((a, b) => a.left - b.left).slice(1)
      .map((label, i) => [labels[i]!, label] as const)
      .filter(([prev, next]) => next.left - prev.right < 1)
      .map(([prev, next]) => `${prev.text}|${next.text}`))
    expect(crowded).toEqual([])
  })

  test('ticks are bounded even with a 1minute interval over months (mermaid PR #7197)', () => {
    const { model, schedule } = layoutOf(`gantt
      dateFormat YYYY-MM-DD
      tickInterval 1minute
      A :a, 2024-01-01, 90d
    `)
    const ticks = resolveTicks(schedule, model)
    expect(ticks.length).toBeGreaterThan(0)
    expect(ticks.length).toBeLessThanOrEqual(GANTT_MAX_TICKS + 1)
  })

  test('week ticks align to the configured weekday', () => {
    const { model, schedule } = layoutOf(`gantt
      dateFormat YYYY-MM-DD
      tickInterval 1week
      weekday monday
      A :a, 2024-01-03, 21d
    `)
    const ticks = resolveTicks(schedule, model)
    expect(ticks.length).toBeGreaterThan(0)
    for (const t of ticks) {
      const dow = new Date(t.time).getUTCDay()
      expect(dow).toBe(1) // Monday
    }
  })

  test('today marker maps into plot coordinates only when supplied and in range', () => {
    const n = normalizeMermaidSource(BASIC)
    const model = parseGanttModel(n.lines)
    const schedule = resolveGanttSchedule(model, { today: '2024-01-05' })
    const layout = layoutGantt(model, schedule, { today: schedule.today })
    expect(layout.todayX).toBeDefined()
    expect(layout.todayX!).toBeGreaterThanOrEqual(layout.plot.x)
    expect(layout.todayX!).toBeLessThanOrEqual(layout.plot.x + layout.plot.w)
    const without = layoutGantt(model, resolveGanttSchedule(model))
    expect(without.todayX).toBeUndefined()
    const outOfRange = resolveGanttSchedule(model, { today: '2030-01-01' })
    expect(layoutGantt(model, outOfRange, { today: outOfRange.today }).todayX).toBeUndefined()
  })
})
