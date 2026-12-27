// Reproduce quality and coverage independently of first-render timings.
// bun eval/basalt/probe/gap-four.ts BASE_TREE PANEL_CLASSES MODE OUTPUT
// MODE is off, deps, broad, guarded, joint or custom. BASE_TREE is an installed checkout.
// custom reads AGENTIC_MERMAID_GAP_PLANNER_CONSTRUCT. Optional fifth argument
// supplies a separate JSON array of {id, source} adversarial cases for strict checks.
// PANEL_CLASSES is the classes.json emitted by first-render-panel.ts.
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { RenderedLayout } from '../../../src/agent/types.ts'
import type { RouteStorage } from '../../../src/basalt/graph/route/model.ts'

const [tree, cohort, mode, output, additional] = process.argv.slice(2)
if (!tree || !cohort || !mode || !output || !['off', 'deps', 'broad', 'guarded', 'joint', 'custom'].includes(mode)) throw Error('Expected BASE_TREE PANEL_CLASSES MODE OUTPUT')
const base = resolve(tree), trial = resolve(import.meta.dir, '../../..')
const classes = JSON.parse(readFileSync(cohort, 'utf8')) as Record<string, { solver: number }>
if (Object.keys(classes).length !== 217 || Object.values(classes).filter(r => r.solver).length !== 117) throw Error('Wrong cohort')
const switches = 'declined,close,captions,clipped,gaps,sides,ink,deps,rawsides'
process.env.AGENTIC_MERMAID_EXPERIMENTS = 'text-spans'
process.env.AGENTIC_MERMAID_ELK_CACHE = '0'
process.env.AGENTIC_MERMAID_GAP_PLANNER = mode === 'off' || mode === 'deps' ? 'off' : 'skip'
const selection = mode === 'custom' ? process.env.AGENTIC_MERMAID_GAP_PLANNER_CONSTRUCT
  : mode === 'off' ? '' : mode === 'deps' ? 'deps'
  : switches + (mode === 'guarded' ? ',guard' : mode === 'joint' ? ',joint,components' : '')
if (selection === undefined) throw Error('custom mode needs explicit planner switches')
process.env.AGENTIC_MERMAID_GAP_PLANNER_CONSTRUCT = selection

const { realDiagrams } = await import('../../quality/real-diagrams.ts')
const { paintedTextApi } = await import('../../shared/painted-text.ts')
const { score, placementCount, misleadingCount } = await import('../../quality/score.ts')
const { withRouteStageObserver } = await import('../../../src/basalt/graph/route/observation.ts')
const { gapPlanOf } = await import('../../../src/basalt/graph/plan/planner.ts')
const { componentReportOf } = await import('../../../src/basalt/graph/plan/components.ts')
const engine = async (root: string) => ({
  render: (await import(root + '/src/index.ts')).renderMermaidSVGWithReceipt,
  layout: (await import(root + '/src/agent/index.ts')).layoutMermaidWithReceipt,
  paint: await paintedTextApi(root),
})
const old = await engine(base), now = await engine(trial)
const sha = (s: string) => createHash('sha256').update(s).digest('hex')
function run(api: typeof old, source: string, strict = false) {
  try {
    const { svg, receipt } = api.render(source, { certify: true, ...(strict ? { layoutSafety: 'strict' } : {}) })
    return { svg: sha(svg), receipt: sha(JSON.stringify(receipt)), status: receipt.layoutCertification?.status ?? 'n/a' }
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) }
  }
}
function inspect(api: typeof old, source: string) {
  const layout: RenderedLayout = api.layout(source).layout
  const findings = score(layout, { ...api.paint(source), source })
  const visible = layout.edges.filter(e => e.visibility !== 'hidden')
  const endpoints = new Map<string, string[]>()
  for (const e of visible) {
    const last = e.path.at(-1)
    if (last) {
      const key = JSON.stringify([e.to, ...last])
      let list = endpoints.get(key)
      if (!list) endpoints.set(key, list = [])
      list.push(e.id)
    }
  }
  // Sharing a terminal is an inspection signal. It says nothing by itself
  // about the painted arrow shape, legal sharing, or junction ownership.
  const shared = [...endpoints.values()].filter(list => list.length > 1)
  const content = sha(JSON.stringify({
    nodes: layout.nodes.map(n => [n.id, n.parentId, n.role, n.shape, n.label, n.labelVisibility]),
    edges: layout.edges.map(e => [e.id, e.parentId, e.from, e.to, e.visibility, e.label?.text]),
    groups: layout.groups.map(g => [g.id, g.label, g.members, g.parentId, g.regionKind, g.outline]),
  }))
  return { content, shared, findings, order: [misleadingCount(findings), findings.crossings, placementCount(findings), findings.bends] }
}
const rows = []
const real = await realDiagrams()
const extra: { id: string; source: string }[] = additional ? JSON.parse(readFileSync(additional, 'utf8')) : []
const cases = [...real, ...extra]
if (new Set(cases.map(d => d.id)).size !== cases.length) throw Error('Duplicate case IDs')
const stress = new Set(extra.map(d => d.id))
for (const { id, source } of cases) {
  const before = run(old, source)
  const trace: string[][] = []
  const components: ReturnType<typeof componentReportOf>[] = []
  const conflicts: number[][] = []
  let candidates = 0, rolledBack = 0
  const after = withRouteStageObserver((name: string, state: RouteStorage) => {
    if (name === 'extractEdgesRecursively') candidates++
    if (name === 'gapPlanner:declined') rolledBack++
    if (name === 'construct:components') components.push(componentReportOf(state))
    if (name === 'gapPlanner') {
      const plan = gapPlanOf(state)
      trace.push(plan?.status.slice() ?? [])
      conflicts.push([...(plan?.conflictEdges ?? [])])
    }
  }, () => run(now, source))
  const changed = before.svg !== after.svg
  const detail = changed && before.svg && after.svg ? { a: inspect(old, source), b: inspect(now, source) } : undefined
  const strict = classes[id] || stress.has(id) ? [run(old, source, true), run(now, source, true)] : undefined
  rows.push({ id, solver: classes[id]?.solver, candidates, rolledBack, trace, components, conflicts, extra: stress.has(id), before, after, changed, detail, strict })
}
if (rows.filter(r => r.solver).length !== 117) throw Error('Incomplete cohort')
writeFileSync(output, JSON.stringify({ mode, selection, rows }))
console.log(mode, rows.length, 'diagrams,', rows.filter(r => r.changed).length, 'SVG changes,', rows.filter(r => r.before.status !== r.after.status).length, 'certification changes')
