// The quality scorer's same-target shared runs and covered text (eval/quality/score.ts).
import { expect, test } from 'bun:test'
import { score, sameTargetRuns } from '../../eval/quality/score.ts'
import { officialDiagrams } from '../../eval/quality/real-diagrams.ts'
import { paintedTextApi, textCollisions } from '../../eval/shared/painted-text.ts'
import { layoutMermaidWithReceipt } from '../agent/index.ts'
import type { RenderedLayout } from '../agent/types.ts'

// Routes from A and B into T. A run shared back into one route's first
// segment, longer than that route's way to the junction, reads as that route
// leaving its source; a shared run that parts again hides which continues. A
// trunk that joins near the target, or a bus whose members drop onto it, is
// a sanctioned fan-in.
test('a shared run into one target misleads unless it is a fan-in to one arrowhead', () => {
  for (const [name, a, b, misleading] of [
    ['B rides A out of A', [[50, 40], [50, 200]], [[150, 40], [150, 60], [50, 60], [50, 200]], 1],
    ['B joins A near T', [[50, 40], [50, 200]], [[150, 40], [150, 180], [50, 180], [50, 200]], 0],
    ['A and B drop onto a bus', [[20, 40], [20, 60], [100, 60], [100, 80]], [[60, 40], [60, 60], [100, 60], [100, 80]], 0],
    ['A and B part before T', [[0, 0], [0, 50], [100, 50], [100, 100]], [[50, 0], [50, 50], [80, 50], [80, 100]], 1],
  ] as Array<[string, Array<[number, number]>, Array<[number, number]>, number]>) {
    const layout = { edges: [{ id: 'a', from: 'A', to: 'T', path: a }, { id: 'b', from: 'B', to: 'T', path: b }] } as unknown as RenderedLayout
    expect([name, sameTargetRuns(layout)]).toEqual([name, misleading])
    // Routes from one source may run together.
    const sameSource = { edges: [{ id: 'a', from: 'A', to: 'T', path: a }, { id: 'b', from: 'A', to: 'T', path: b }] } as unknown as RenderedLayout
    expect(sameTargetRuns(sameSource)).toBe(0)
  }
})

// Text covered by other text, or drawn over another subject's mark, read from
// the painting of real official examples. The defects are today's renders
// (a renderer fix empties its row). The clean rows hold text the reader can
// read beside paint that is not an obstacle: Sankey labels over flow bands
// (and, since 4edf53480, clear of the next layers' bars and labels), Venn
// intersection labels inside other sets' circles, a Gantt milestone label
// beside its diamond (since 70ff58fac placed it by the drawn diamond), Quadrant
// point labels clear of the border, the axis labels and the points (Campaign
// A once ran under "High Reach"), ZenUML note cards laid
// over an activation bar, turned Gitgraph commit labels that start beside
// their commit, clear of its rail and mark (the pill used to be centred under
// the commit, so #9's long cherry-pick label ran back across both), and
// Wardley maps (since Wardley placed every label clear of other labels and
// foreign lines: #15 hid "Commodity" under the annotation legend; #18 ran
// caption leaders through notes and a "[buy]" tag).
const paint = await paintedTextApi()
const official = new Map(officialDiagrams().map(diagram => [diagram.id, diagram.source]))
test.each([
  ['official/wardley:wardley.md#15', []],
  ['official/wardley:wardley.md#18', []],
  ['official/quadrant:quadrantChart.md#2', []],
  ['official/sankey:sankey.md#0', []],
  ['official/gantt:gantt.md#10', []],
  ['official/venn:venn.md#0', []],
  ['official/zenuml:zenuml.md#7', []],
  ['official/gitgraph:gitgraph.md#9', []],
] as const)('%s: covered text', (id, expected) => {
  const source = official.get(id)!
  const { painting } = paint(source)
  const collisions = textCollisions(painting)
  expect(collisions.map(c => `${c.kind}: ${c.detail}`)).toEqual([...expected])
  const scored = score(layoutMermaidWithReceipt(source).layout, { painting, source })
  expect([scored.textOverText, scored.textOverMark]).toEqual([collisions.filter(c => c.kind === 'text-over-text').length, collisions.filter(c => c.kind === 'text-over-mark').length])
})
