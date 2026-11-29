// The quality scorer's same-target shared runs and covered text (eval/quality/score.ts).
import { expect, test } from 'bun:test'
import { bentArrowheads, labelInkOverlaps, score, sameTargetRuns } from '../../eval/quality/score.ts'
import { officialDiagrams } from '../../eval/quality/real-diagrams.ts'
import { paintedTextApi, textCollisions } from '../../eval/shared/painted-text.ts'
import { layoutMermaidWithReceipt } from '../agent/index.ts'
import type { RenderedLayout } from '../agent/types.ts'

// Routes from A and B into T. A run shared back into one route's first
// segment, longer than that route's way to the junction, reads as that route
// leaving its source; a shared run that parts again hides which continues. A
// trunk that joins near the target, or a bus whose members drop onto it, is
// a sanctioned fan-in. So is a join past a node that begins between A's face
// and the junction: B, a rank below A, joins A's straight drop below its own
// rank (mermaid#6476's Nine --> Twelve onto Six --> Twelve).
const A = { id: 'A', x: 30, y: 20, w: 40, h: 20 }, T = { id: 'T', x: 30, y: 300, w: 40, h: 20 }
test('a shared run into one target misleads unless it is a fan-in to one arrowhead', () => {
  for (const [name, a, b, misleading, nodes = []] of [
    ['B rides A out of A', [[50, 40], [50, 200]], [[150, 40], [150, 60], [50, 60], [50, 200]], 1, [A, { id: 'B', x: 130, y: 20, w: 40, h: 20 }, T]],
    ['B joins A near T', [[50, 40], [50, 200]], [[150, 40], [150, 180], [50, 180], [50, 200]], 0],
    ['A and B drop onto a bus', [[20, 40], [20, 60], [100, 60], [100, 80]], [[60, 40], [60, 60], [100, 60], [100, 80]], 0],
    ['A and B part before T', [[0, 0], [0, 50], [100, 50], [100, 100]], [[50, 0], [50, 50], [80, 50], [80, 100]], 1],
    ['B joins A below its own rank', [[50, 40], [50, 300]], [[150, 100], [150, 110], [50, 110], [50, 300]], 0, [A, { id: 'B', x: 130, y: 80, w: 40, h: 20 }, T]],
  ] as Array<[string, Array<[number, number]>, Array<[number, number]>, number, object[]?]>) {
    const layout = { nodes, edges: [{ id: 'a', from: 'A', to: 'T', path: a }, { id: 'b', from: 'B', to: 'T', path: b }] } as unknown as RenderedLayout
    expect([name, sameTargetRuns(layout)]).toEqual([name, misleading])
    // Routes from one source may run together.
    const sameSource = { edges: [{ id: 'a', from: 'A', to: 'T', path: a }, { id: 'b', from: 'A', to: 'T', path: b }] } as unknown as RenderedLayout
    expect(sameTargetRuns(sameSource)).toBe(0)
  }
})

// labelInkOverlaps judges only the ink the painting's covered-text findings
// leave out: glyphs (a node's own image placeholder over its label) and routes
// through text. A caption's pill over another caption is textOverMark's, read
// with paint order (mermaid#4813's "Vendor Partners" is painted over the pill
// that hides "Profit Centers", so only one of the two is hidden).
test('label ink counts glyphs and routes over text, not pills or nodes', () => {
  const label = { x: 10, y: 10, w: 40, h: 12 }
  const node = { id: 'N', x: 0, y: 0, w: 60, h: 40, label: 'N', labelBounds: label }
  const caption = (x: number) => ({ id: `e${x}`, from: 'P', to: 'Q', path: [[x, 100], [x, 200]], label: { text: 'c', bounds: { x: x - 20, y: 140, w: 40, h: 12 } } })
  for (const [name, layout, glyphs, expected] of [
    ['own glyph over its label', { kind: 'flowchart', nodes: [node], edges: [] }, [{ owner: 'N', box: { x: 20, y: 5, w: 24, h: 24 } }], 1],
    ['route through a Class label', { kind: 'class', nodes: [node], edges: [{ id: 'r', from: 'P', to: 'Q', path: [[30, -10], [30, 60]] }] }, [], 1],
    ['route ending at the labelled node', { kind: 'class', nodes: [node], edges: [{ id: 'r', from: 'P', to: 'N', path: [[30, -10], [30, 60]] }] }, [], 0],
    ['caption pill over another caption', { kind: 'flowchart', nodes: [], edges: [caption(100), caption(130)] }, [], 0],
  ] as const) expect([name, labelInkOverlaps(layout as unknown as RenderedLayout, glyphs)]).toEqual([name, expected])
})

// An arrowhead whose line turns closer to the tip than the head is deep sits
// on the bend (mermaid#6131's 4px arrivals dropped 6px from a run under the
// group title onto an 8px head). The depth is the marker's own ink back from
// refX, scaled by its viewBox and, in stroke-width units, by the stroke; a
// rounded corner ends the straight run where its curve starts.
test('an arrowhead on a bend is a terminal run shorter than the marker depth', () => {
  const svg = (line: string) => `<svg><defs>
    <marker id="fixed" markerWidth="8" markerHeight="8" refX="8" refY="4" orient="auto" markerUnits="userSpaceOnUse"><polygon points="0 0, 8 4, 0 8" /></marker>
    <marker id="scaled" markerWidth="16" markerHeight="12" refX="13" refY="6" orient="auto-start-reverse" viewBox="0 0 8 6"><polygon points="7 1, 13 6, 7 11, 1 6" /></marker>
    <marker id="dot" markerWidth="8" markerHeight="8" refX="4" refY="4"><circle cx="4" cy="4" r="3" /></marker>
  </defs>${line}</svg>`
  for (const [name, line, expected] of [
    ['6px drop onto an 8px head', '<polyline points="0,0 0,50 40,50 40,56" stroke-width="4px" marker-end="url(#fixed)" />', 1],
    ['10px drop onto an 8px head', '<polyline points="0,0 0,50 40,50 40,60" marker-end="url(#fixed)" />', 0],
    ['collinear waypoints extend the run', '<polyline points="0,0 0,50 40,50 40,54 40,60" marker-end="url(#fixed)" />', 0],
    ['rounded corner ends the run where it starts', '<path d="M0,0 L0,46 Q0,50 4,50 L10,50" marker-end="url(#fixed)" />', 1],
    ['viewBox and stroke scale a start marker', '<polyline points="0,20 0,0 40,0" stroke-width="1" marker-start="url(#scaled)" />', 1],
    ['circle marker has no depth to read', '<polyline points="0,0 0,50 40,50 40,52" marker-end="url(#dot)" />', 0],
  ] as const) expect([name, bentArrowheads(svg(line))]).toEqual([name, expected])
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
// the commit, so #9's long cherry-pick label ran back across both; #11's
// short "b" sits beside the turned "fix(client)…" pill, inside only its
// axis-aligned box), and Wardley maps (since Wardley placed every label clear of other labels and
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
  ['official/gitgraph:gitgraph.md#11', []],
] as const)('%s: covered text', (id, expected) => {
  const source = official.get(id)!
  const { painting } = paint(source)
  const collisions = textCollisions(painting)
  expect(collisions.map(c => `${c.kind}: ${c.detail}`)).toEqual([...expected])
  const scored = score(layoutMermaidWithReceipt(source).layout, { painting, source })
  expect([scored.textOverText, scored.textOverMark]).toEqual([collisions.filter(c => c.kind === 'text-over-text').length, collisions.filter(c => c.kind === 'text-over-mark').length])
})
