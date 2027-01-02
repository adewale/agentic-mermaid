// Hubs: the nodes a diagram's source centres its links on, and whether the
// drawing shows them as centres (docs/contributing/diagram-quality.md,
// "Placement findings", `obscuredHubs`).
//
// Which node is a hub is read from the source alone (the links of its typed
// body), so no drawing can change it. Whether a hub shows up is read from the
// drawn geometry (node boxes and route points), so a drawing by any renderer
// is judged the same way. The thresholds were set by an independent review of
// every real Flowchart and State hub drawn by us, Mermaid 13 and Pele.

import type { MermaidGraph } from '../../src/types.ts'

type XY = readonly [number, number]
export interface HubBox { id: string; x: number; y: number; w: number; h: number }
/** The geometry a hub is judged on: node and group boxes and each route, as
 * `RenderedLayout` carries them. */
export interface HubDrawing {
  nodes: readonly HubBox[]
  groups?: readonly HubBox[]
  edges: readonly { from: string; to: string; path: readonly XY[]; visibility?: 'visible' | 'hidden' }[]
}
export interface Hub { id: string; links: number }

/** A hub has at least this many links, and at least HUB_MEDIAN_FACTOR times
 * as many as the diagram's median node: every node the review took for a
 * centre, and none it took for an ordinary node. No node with three links
 * was taken for a centre. */
const HUB_MIN_LINKS = 4
const HUB_MEDIAN_FACTOR = 1.5

/** The hubs of a Flowchart or State graph: nodes with at least HUB_MIN_LINKS
 * links and HUB_MEDIAN_FACTOR times the median node's. Links are counted one
 * by one, in and out (two links between the same pair are two). A `~~~` link
 * only places nodes and a self-loop joins no other node, so neither counts.
 * Subgraphs and State composites are not nodes; a link to one counts for the
 * node at its other end. Start and end pseudo-states are markers, never hubs. */
export function sourceHubs(graph: MermaidGraph): Hub[] {
  const groups = new Set<string>()
  const walk = (subgraph: MermaidGraph['subgraphs'][number]): void => { groups.add(subgraph.id); subgraph.children.forEach(walk) }
  graph.subgraphs.forEach(walk)
  const links = new Map([...graph.nodes.keys()].filter(id => !groups.has(id)).map(id => [id, 0]))
  for (const edge of graph.edges) {
    if (edge.style === 'invisible' || edge.source === edge.target) continue
    for (const end of [edge.source, edge.target]) if (links.has(end)) links.set(end, links.get(end)! + 1)
  }
  const median = middle([...links.values()])
  return [...links]
    .filter(([id, n]) => n >= HUB_MIN_LINKS && n >= HUB_MEDIAN_FACTOR * median && !/^state-(?:start|end)$/.test(graph.nodes.get(id)?.shape ?? ''))
    .map(([id, n]) => ({ id, links: n }))
}

// Lengths are read in drawing units: the side of the square each node would
// have if the drawing's extent (nodes and visible routes) were shared out
// among them, so neither a drawing's scale nor its renderer's node sizes
// decide (`drawingUnit`).

/** A hub link detours when its drawn length exceeds the gap between the two
 * outlines (across plus along) by more than this many drawing units. */
const DETOUR_UNITS = 1.5
/** A hub's links merge when this many share the stem out of it: the review
 * read a two-way split as a hub and three or more links in one stem as not. */
const MERGED_LINKS = 3
/** The stem out of a hub (px), and how near (px) another link runs along it. */
const STEM = 8, STEM_SHARE = 2
/** A hub's neighbours are scattered when its median link is longer than this many drawing units. */
const FAR_UNITS = 1.75

const middle = (values: readonly number[]): number => [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0
const length = (path: readonly XY[]): number => path.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - path[i]![0], p[1] - path[i]![1]), 0)
const at = (path: readonly XY[], distance: number): XY => {
  let rest = distance
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!, b = path[i]!, step = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (rest <= step) { const t = step ? rest / step : 0; return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])] }
    rest -= step
  }
  return path.at(-1)!
}
const segmentGap = (q: XY, a: XY, b: XY): number => {
  const dx = b[0] - a[0], dy = b[1] - a[1], span = dx * dx + dy * dy
  const t = span ? Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / span)) : 0
  return Math.hypot(q[0] - a[0] - t * dx, q[1] - a[1] - t * dy)
}
const pathGap = (q: XY, path: readonly XY[]): number => Math.min(...path.slice(1).map((b, i) => segmentGap(q, path[i]!, b)))
const boxGap = (a: HubBox, b: HubBox): number =>
  Math.max(0, b.x - a.x - a.w, a.x - b.x - b.w) + Math.max(0, b.y - a.y - a.h, a.y - b.y - b.h)
const pointGap = ([x, y]: XY, b: HubBox): number => Math.hypot(Math.max(0, b.x - x, x - b.x - b.w), Math.max(0, b.y - y, y - b.y - b.h))

/** The drawing unit: the square root of the drawing's extent per node. */
function drawingUnit(drawing: HubDrawing): number {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  const add = ([x, y]: XY) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y) }
  for (const n of drawing.nodes) { add([n.x, n.y]); add([n.x + n.w, n.y + n.h]) }
  for (const edge of drawing.edges) if (edge.visibility !== 'hidden') edge.path.forEach(add)
  return Math.sqrt((x1 - x0) * (y1 - y0) / drawing.nodes.length)
}

/** `merged` is the largest number of the hub's links that leave it through one stem. */
export interface HubReading { hub: string; links: number; detours: number; merged: number; medianLength: number; obscured: boolean }

/** How a drawing shows one hub, reading each of its drawn links from the
 * hub's end. The hub is obscured when a link detours round the drawing
 * (DETOUR_UNITS), when MERGED_LINKS or more links leave it through one stem,
 * so the reader cannot tell them apart where they meet it, or when its median
 * link is longer than FAR_UNITS, its neighbours scattered across the drawing.
 * Undefined when the hub or none of its links is drawn. */
export function readHub(drawing: HubDrawing, hub: Hub): HubReading | undefined {
  const boxes = new Map([...drawing.groups ?? [], ...drawing.nodes].map(box => [box.id, box]))
  const own = boxes.get(hub.id)
  if (!own) return undefined
  const routes: XY[][] = [], lengths: number[] = []
  let detours = 0
  const unit = drawingUnit(drawing)
  for (const edge of drawing.edges) {
    if (edge.visibility === 'hidden' || edge.from === edge.to || (edge.from !== hub.id && edge.to !== hub.id) || edge.path.length < 2) continue
    const other = boxes.get(edge.from === hub.id ? edge.to : edge.from)
    if (!other) continue
    const route = pointGap(edge.path[0]!, own) <= pointGap(edge.path.at(-1)!, own) ? [...edge.path] : [...edge.path].reverse()
    const drawn = length(route)
    routes.push(route); lengths.push(drawn / unit)
    if ((drawn - boxGap(own, other)) / unit > DETOUR_UNITS) detours++
  }
  if (!routes.length || !(unit > 0)) return undefined
  // The largest number of links in one stem: a link's stem and every other
  // link running along it. Two separate two-way splits are two stems of two.
  const merged = Math.max(...routes.map((route, i) => {
    const stem = Math.min(STEM, length(route) / 2)
    const samples = [0.25, 0.5, 0.75, 1].map(f => at(route, stem * f))
    return 1 + routes.filter((other, j) => j !== i && samples.every(q => pathGap(q, other) < STEM_SHARE)).length
  }))
  const medianLength = middle(lengths)
  return { hub: hub.id, links: routes.length, detours, merged, medianLength, obscured: detours > 0 || merged >= MERGED_LINKS || medianLength > FAR_UNITS }
}

/** Hubs of the source (a Flowchart or State graph) that the drawing obscures. */
export function obscuredHubs(drawing: HubDrawing, graph: MermaidGraph | undefined): number {
  return graph ? sourceHubs(graph).filter(hub => readHub(drawing, hub)?.obscured).length : 0
}
