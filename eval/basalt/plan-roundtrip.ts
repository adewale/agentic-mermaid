// Plan-table round trip (decision 75, investigation 1 §9 step 1).
//
// For every real Flowchart and State diagram: render it; render it again with
// each candidate's finished routes and captions replaced by geometry
// regenerated from plan tables extracted from them; compare the SVG bytes.
// `--mode residuals` writes each residual from its stored value (checks the
// harness: every other field is carried); `--mode pure` writes the planner's
// default instead (the round trip proper).
//
//   bun eval/basalt/plan-roundtrip.ts --mode pure --out /tmp/plan.json
// Configuration is read at import, so the caches are set off before any
// renderer module loads: the ELK and output caches would otherwise answer the
// second render without running the route stages.
import { writeFileSync } from 'node:fs'
import type { RouteStorage } from '../../src/basalt/graph/route/model.ts'
import type { PlanInput, PlanTables, PlanGeometry } from '../../src/basalt/graph/plan/tables.ts'
process.env.AGENTIC_MERMAID_ELK_CACHE = '0'
process.env.AGENTIC_MERMAID_EXPERIMENTS = 'text-spans'
const { realDiagrams } = await import('../quality/real-diagrams.ts')
const { mermaidFirstLine } = await import('../../src/mermaid-source-wrapper.ts')
const { detectCompatibilityGraphFamilyFromFirstLine } = await import('../../src/shared/family-router.ts')
const { renderMermaidSVG } = await import('../../src/index.ts')
const { withBasaltPublicSvg } = await import('../../src/basalt/graph/public-staging.ts')
const { withRouteStageObserver } = await import('../../src/basalt/graph/route/observation.ts')
const { readPlanInput, writePlanGeometry } = await import('../../src/basalt/graph/plan/storage.ts')
const { extractPlanTables } = await import('../../src/basalt/graph/plan/extract.ts')
const { regeneratePlanGeometry } = await import('../../src/basalt/graph/plan/regenerate.ts')
const argument = (name: string, fallback: string) => { const at = process.argv.indexOf(`--${name}`); return at < 0 ? fallback : process.argv[at + 1]! }
const mode = argument('mode', 'pure'), out = argument('out', ''), only = argument('only', '')
const root = new URL('../..', import.meta.url).pathname

const timing = Number(argument('timing', '0'))
// Calling-thread CPU time, as the programme's benchmarks measure it.
const { dlopen, ptr } = await import('bun:ffi')
const clock = dlopen('libc.so.6', { clock_gettime: { args: ['i32', 'ptr'], returns: 'i32' } }).symbols
const spec = new BigInt64Array(2), specAt = ptr(spec)
const now = () => { clock.clock_gettime(3, specAt); return Number(spec[0]) * 1e3 + Number(spec[1]) / 1e6 }

/** Each stage's routes and anchors, moved into the final frame, so a residual
 * can be traced to the stage that produced its value and kept it after. */
interface Snapshot { pass: string; routes: { x: number; y: number }[][]; anchors: ({ x: number; y: number } | undefined)[] }
function snapshot(pass: string, state: RouteStorage): Snapshot {
  return { pass, routes: state.edges.map(edge => state.pathPoints(edge.path).map(point => ({ x: point.x, y: point.y }))),
    anchors: state.edges.map(edge => edge.label === undefined ? undefined : { ...state.point(edge.label) }) }
}
function shift(history: Snapshot[], dx: number, dy: number): void {
  for (const step of history) {
    for (const route of step.routes) for (const point of route) { point.x += dx; point.y += dy }
    for (const anchor of step.anchors) if (anchor) { anchor.x += dx; anchor.y += dy }
  }
}
function producer(history: readonly Snapshot[], edge: number, axis: 0 | 1, value: number, anchor = false): string {
  const has = (step: Snapshot) => {
    if (anchor) { const point = step.anchors[edge]; return point !== undefined && Math.abs((axis === 0 ? point.x : point.y) - value) < 1e-9 }
    return (step.routes[edge] ?? []).some(point => Math.abs((axis === 0 ? point.x : point.y) - value) < 1e-9)
  }
  let at = history.length
  while (at > 0 && has(history[at - 1]!)) at--
  return at === history.length ? 'unattributed' : history[at]!.pass
}

interface CandidateReport {
  edges: number
  stagesMs: number
  extractMs: number
  regenerateMs: number
  writes: { routes: number; anchors: number }
  coords: Record<string, number>
  rules: Record<string, number>
  residuals: { edge: number; role: string; axis: number; value: number; writer: string; producer: string; near: string }[]
  seats: Record<string, number>
  seatResiduals: { edge: number; part: string; value: number; writer: string; producer: string }[]
  mismatches: { edge: number; field: string }[]
  tracks: { count: number; shared: number }
  ends: { faces: number; multiSlot: number }
}

/** Which walls a residual sits nearest to, for the report. */
function near(input: PlanInput, axis: 0 | 1, value: number): string {
  let best = Infinity, label = ''
  const offer = (at: number, what: string) => { const d = value - at; if (Math.abs(d) < Math.abs(best)) { best = d; label = what } }
  input.nodes.forEach(node => { offer(node.box[axis], 'node.start'); offer(node.box[axis] + node.box[axis + 2]!, 'node.end'); offer(node.box[axis] + node.box[axis + 2]! / 2, 'node.center') })
  input.groups.forEach(group => { offer(group.box[axis], 'group.start'); offer(group.box[axis] + group.box[axis + 2]!, 'group.end'); if (axis === 1) offer(group.box[1] + group.header, 'group.title') })
  return `${label}${best >= 0 ? '+' : ''}${Number(best.toFixed(4))}`
}

function compare(input: PlanInput, tables: PlanTables, geometry: PlanGeometry, report: CandidateReport): void {
  for (const [edge, points] of input.routes.entries()) {
    const next = geometry.routes[edge]!, fields = new Set<string>()
    for (const [at, point] of points.entries()) {
      const ids = tables.routes[edge]![at]!
      if (point.x !== next[at]!.x) fields.add(tables.coords[ids[0]]!.role)
      if (point.y !== next[at]!.y) fields.add(tables.coords[ids[1]]!.role)
    }
    const anchor = input.anchors[edge], regenerated = geometry.anchors[edge]
    if (anchor && regenerated && (anchor.x !== regenerated.x || anchor.y !== regenerated.y)) fields.add('caption')
    for (const field of fields) report.mismatches.push({ edge, field })
  }
}

function candidate(state: RouteStorage, writers: readonly string[], history: readonly Snapshot[], stagesMs: number): CandidateReport {
  const input = readPlanInput(state)
  const t0 = now(), tables = extractPlanTables(input), t1 = now()
  const geometry = regeneratePlanGeometry(input, tables, mode === 'pure'), t2 = now()
  const report: CandidateReport = { edges: input.edges.length, stagesMs, extractMs: t1 - t0, regenerateMs: t2 - t1, writes: { routes: 0, anchors: 0 },
    coords: {}, rules: {}, residuals: [], seats: {}, seatResiduals: [], mismatches: [], tracks: { count: tables.tracks.length, shared: tables.tracks.filter(track => new Set(track.pieces.map(piece => piece.edge)).size > 1).length },
    ends: { faces: new Set(tables.ends.map(end => `${end.owner.kind}${end.owner.index}${end.side}`)).size, multiSlot: tables.ends.filter(end => end.slots > 1).length } }
  for (const coord of tables.coords) {
    report.coords[coord.role] = (report.coords[coord.role] ?? 0) + 1
    const key = `${coord.role}:${coord.rule.kind}`
    report.rules[key] = (report.rules[key] ?? 0) + 1
    if (coord.rule.kind === 'residual') report.residuals.push({ edge: coord.edge, role: coord.role, axis: coord.axis, value: coord.rule.value, writer: writers[coord.edge] ?? '?', producer: producer(history, coord.edge, coord.axis, coord.rule.value), near: near(input, coord.axis, coord.rule.value) })
  }
  for (const seat of tables.seats) {
    if (!seat) continue
    const key = `${seat.along.kind}/${seat.across.kind}`
    report.seats[key] = (report.seats[key] ?? 0) + 1
    const runs = input.routes[seat.edge]!, axis: 0 | 1 = runs[seat.run]!.x === runs[seat.run + 1]?.x ? 0 : 1, anchor = input.anchors[seat.edge]!
    if (seat.along.kind === 'residual') report.seatResiduals.push({ edge: seat.edge, part: 'along', value: seat.along.value, writer: writers[seat.edge] ?? '?', producer: producer(history, seat.edge, (1 - axis) as 0 | 1, seat.along.value, true) })
    if (seat.across.kind === 'residual') report.seatResiduals.push({ edge: seat.edge, part: 'across', value: seat.across.value, writer: writers[seat.edge] ?? '?', producer: producer(history, seat.edge, axis, axis === 0 ? anchor.x : anchor.y, true) })
  }
  // Field classes always compare the residual-free regeneration with the
  // drawing, so they count the drawn candidates, not fallbacks a changed
  // drawing may provoke.
  compare(input, tables, mode === 'pure' ? geometry : regeneratePlanGeometry(input, tables, true), report)
  report.writes = writePlanGeometry(state, geometry)
  return report
}

const all = await realDiagrams(root)
const diagrams = all.filter(diagram => ['flowchart', 'state'].includes(String(detectCompatibilityGraphFamilyFromFirstLine(mermaidFirstLine(diagram.source)))))
  .filter(diagram => !only || only.split(',').includes(diagram.id))
const render = (source: string) => withBasaltPublicSvg(() => renderMermaidSVG(source))

if (timing > 0) {
  // Per diagram: whole render, the route stages (stage 1 published to stage 19
  // published), and extract and regenerate on the finished candidates. No
  // geometry is written. Median of `timing` renders after one warm-up pass.
  const median = (values: number[]) => { const sorted = [...values].sort((a, b) => a - b); return sorted[sorted.length >> 1]! }
  for (const diagram of diagrams) render(diagram.source)
  const rows: { id: string; render: number; stages: number; extract: number; regenerate: number }[] = []
  for (const diagram of diagrams) {
    const samples = { render: [] as number[], stages: [] as number[], extract: [] as number[], regenerate: [] as number[] }
    for (let round = 0; round < timing; round++) {
      let stages = 0, extract = 0, regenerate = 0, started = 0, own = 0
      const t0 = now()
      withRouteStageObserver((pass, state) => {
        if (pass === 'extractEdgesRecursively') { started = now(); return }
        if (pass !== 'placeStateNotes') return
        const entry = now(); stages += entry - started
        const input = readPlanInput(state), a = now(), tables = extractPlanTables(input), b = now()
        regeneratePlanGeometry(input, tables, true); const c = now()
        extract += b - a; regenerate += c - b; own += c - entry
      }, () => render(diagram.source))
      samples.render.push(now() - t0 - own); samples.stages.push(stages); samples.extract.push(extract); samples.regenerate.push(regenerate)
    }
    rows.push({ id: diagram.id, render: median(samples.render), stages: median(samples.stages), extract: median(samples.extract), regenerate: median(samples.regenerate) })
  }
  const sum = (key: 'render' | 'stages' | 'extract' | 'regenerate') => rows.reduce((total, row) => total + row[key], 0)
  console.log(JSON.stringify({ timing, render: sum('render'), stages: sum('stages'), extract: sum('extract'), regenerate: sum('regenerate') }))
  if (out) writeFileSync(out, JSON.stringify(rows))
  process.exit(0)
}

const results: unknown[] = []
let observed = 0, identical = 0, controlStable = 0
for (const diagram of diagrams) {
  const control = render(diagram.source), again = render(diagram.source)
  if (control === again) controlStable++
  const candidates: CandidateReport[] = []
  let writers: string[] = [], previous: string[] = [], history: Snapshot[] = [], started = 0
  const fingerprint = (step: Snapshot) => step.routes.map((route, at) => JSON.stringify(route) + '|' + JSON.stringify(step.anchors[at] ?? null))
  const svg = withRouteStageObserver((pass, state) => {
    // Each edge's last writing stage; a uniform origin move is not a writer.
    if (pass === 'extractEdgesRecursively') { history = [snapshot(pass, state)]; previous = fingerprint(history[0]!); writers = previous.map(() => pass); started = now(); return }
    if (pass === 'expandJunctionLayout') return
    if (pass === 'translateGeometryToNonNegativeOrigin') {
      const before = history.at(-1)!, after = snapshot(pass, state)
      const from = before.routes.flat()[0], to = after.routes.flat()[0]
      if (from && to) shift(history, to.x - from.x, to.y - from.y)
      previous = fingerprint(after)
      return
    }
    if (pass !== 'placeStateNotes') {
      const step = snapshot(pass, state), current = fingerprint(step)
      if (current.length === previous.length) current.forEach((value, at) => { if (value !== previous[at]) writers[at] = pass })
      previous = current; history.push(step)
      return
    }
    observed++
    candidates.push(candidate(state, writers, history, now() - started))
  }, () => render(diagram.source))
  const same = svg === control
  if (same) identical++
  results.push({ id: diagram.id, identical: same, bytes: [control.length, svg.length], candidates })
}
const summary = { mode, diagrams: diagrams.length, identical, controlStable, observed }
console.log(JSON.stringify(summary))
if (out) writeFileSync(out, JSON.stringify({ summary, results }))
