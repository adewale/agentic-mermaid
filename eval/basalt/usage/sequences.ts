// Edit sequences for the real-usage benchmark (issue #651): for each real
// diagram, about eight typical agent edits made through the typed editing
// surface an agent reaches (`applyOps`, the MCP `mutate` tool's core, in its
// default source-preserving mode), each written out as Mermaid text so every
// compared project renders identical strings. Format: README.md.
//
//   bun eval/basalt/usage/sequences.ts [--out eval/basalt/usage/out/sequences.jsonl] [--quick] [--steps 8]
//
// Deterministic: the same checkout writes the same bytes. Targets are chosen
// by a hash of the diagram id and the step, never by a clock or Math.random.
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { applyOps } from '../../../src/agent/apply.ts'
import { parseRegisteredMermaid, renderMermaidSVG } from '../../../src/agent/core.ts'
import { realDiagrams } from '../../quality/real-diagrams.ts'

// Typed bodies are read structurally, family by family.
type Body = any
type Op = Record<string, unknown>
type Batch = Op[]
/** One kind of edit: candidate batches for the current body, best first. */
type Action = { name: string; candidates: (body: Body, step: Step) => Batch[] }
interface Step { index: number; seed: number; fresh: (base: string) => string; label: string }

const arg = (name: string) => { const i = process.argv.indexOf(name); return i < 0 ? undefined : process.argv[i + 1] }
const here = import.meta.dir
const out = resolve(arg('--out') ?? join(here, 'out', 'sequences.jsonl'))
const wantedSteps = Number(arg('--steps') ?? 8)
const quick = process.argv.includes('--quick')
const debug = arg('--debug')
const only = (family: string) => !debug || debug === family

// Labels an agent writes while working on a diagram.
const LABELS = ['Validate input', 'Retry on failure', 'Send receipt', 'Audit log', 'Cache lookup', 'Notify owner', 'Archive record', 'Escalate', 'Rate limit', 'Health check', 'Refund', 'Load config']
const STYLE = 'fill:#fde68a,stroke:#b45309'

function hash(text: string): number {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  return h >>> 0
}
/** Up to `limit` items of `items`, starting at a seeded position. */
function rotate<T>(items: readonly T[], seed: number, limit = 3): T[] {
  if (!items.length) return []
  const start = seed % items.length
  return Array.from({ length: Math.min(limit, items.length) }, (_, k) => items[(start + k) % items.length]!)
}
const pairs = <T>(items: readonly T[], seed: number): [T, T][] => {
  if (items.length < 2) return []
  const a = rotate(items, seed, 3), b = rotate(items, seed * 7 + 3, 4)
  return a.flatMap(x => b.filter(y => y !== x).map(y => [x, y] as [T, T])).slice(0, 3)
}
const flip = (direction: string | undefined) => (direction === 'LR' || direction === 'RL' ? 'TB' : 'LR')

// ---- graph-shaped families: flowchart, swimlane, agentflow ----------------
const graphNodes = (b: Body): string[] => {
  const g = b.graph
  const ids = new Set<string>(g.nodes instanceof Map ? g.nodes.keys() : Object.keys(g.nodes ?? {}))
  for (const e of g.edges ?? []) { ids.add(e.source); ids.add(e.target) }
  for (const s of g.subgraphs ?? []) ids.delete(s.id)
  return [...ids]
}
const edgeRef = (b: Body, e: { source: string; target: string }) => {
  const same = (b.graph.edges as { source: string; target: string }[]).filter(x => x.source === e.source && x.target === e.target)
  const k = same.indexOf(e)
  return k > 0 ? `${e.source}->${e.target}#${k}` : `${e.source}->${e.target}`
}
const laneOf = (b: Body, id: string): string | undefined => (b.graph.subgraphs as { id: string; nodeIds: string[] }[] | undefined)?.find(s => s.nodeIds?.includes(id))?.id
const graphActions = (lanes: boolean): Action[] => [
  { name: 'add node with edge', candidates: (b, s) => rotate(graphNodes(b), s.seed).map(from => { const id = s.fresh('agent'), parent = lanes ? laneOf(b, from) : undefined; return [{ kind: 'add_node', id, label: s.label, ...(parent ? { parent } : {}) }, { kind: 'add_edge', from, to: id }] }) },
  { name: 'rename label', candidates: (b, s) => rotate(graphNodes(b), s.seed).map(target => [{ kind: 'set_label', target, label: s.label }]) },
  { name: 'add edge', candidates: (b, s) => pairs(graphNodes(b), s.seed).map(([from, to]) => [{ kind: 'add_edge', from, to, label: 'on error' }]) },
  { name: 'retarget edge', candidates: (b, s) => rotate(b.graph.edges ?? [], s.seed).flatMap((e: Body) => rotate(graphNodes(b).filter(n => n !== e.target && n !== e.source), s.seed, 1).map(to => [{ kind: 'remove_edge', id: edgeRef(b, e) }, { kind: 'add_edge', from: e.source, to }])) },
  { name: 'change direction', candidates: b => [[{ kind: 'set_direction', direction: flip(b.graph.direction) }]] },
  { name: 'delete node', candidates: (b, s) => rotate(graphNodes(b), s.seed).map(id => [{ kind: 'remove_node', id }]) },
  { name: 'style node', candidates: (b, s) => rotate(graphNodes(b), s.seed).map(id => [{ kind: 'set_node_style', id, style: STYLE }]) },
  { name: 'add node with edge', candidates: (b, s) => rotate(graphNodes(b), s.seed + 1).map(to => { const id = s.fresh('agent'), parent = lanes ? laneOf(b, to) : undefined; return [{ kind: 'add_node', id, label: s.label, ...(parent ? { parent } : {}) }, { kind: 'add_edge', from: id, to }] }) },
]

// ---- the other families ---------------------------------------------------
const ids = (items: readonly Body[] | undefined, key = 'id'): string[] => (items ?? []).map(item => item[key]).filter((v: unknown): v is string => typeof v === 'string')
const indexes = (items: readonly unknown[] | undefined) => (items ?? []).map((_, i) => i)
const tree = (node: Body): Body[] => [node, ...(node.children ?? []).flatMap(tree)]
const stateIds = (b: Body) => ids(b.states).filter(id => !b.states.find((st: Body) => st.id === id)?.children?.length)
const seqParticipants = (b: Body): string[] => [...new Set([...ids(b.participants), ...(b.messages ?? []).flatMap((m: Body) => [m.from, m.to])])]
const sectionTasks = (b: Body): [number, number][] => (b.sections ?? []).flatMap((sec: Body, si: number) => indexes(sec.tasks).map(ti => [si, ti] as [number, number]))
const periods = (b: Body): [number, number][] => (b.sections ?? []).flatMap((sec: Body, si: number) => indexes(sec.periods).map(pi => [si, pi] as [number, number]))
const kanbanTasks = (b: Body): string[] => (b.columns ?? []).flatMap((c: Body) => ids(c.tasks))
const blocks = (b: Body): Body[] => tree(b.root).slice(1).filter((x: Body) => typeof x.id === 'string')
const zenMessages = (b: Body): Body[] => {
  const found: Body[] = []
  const walk = (value: unknown) => {
    if (Array.isArray(value)) { for (const item of value) walk(item); return }
    if (!value || typeof value !== 'object') return
    if ((value as Body).kind === 'message' && typeof (value as Body).id === 'string') found.push(value)
    for (const child of Object.values(value)) walk(child)
  }
  walk(b.statements)
  return found
}
const zenParticipants = (b: Body): string[] => [...new Set([...ids(b.participants), ...zenMessages(b).flatMap((m: Body) => [m.from, m.to]).filter(Boolean)])]
const sankeyNodes = (b: Body): string[] => [...new Set((b.links ?? []).flatMap((l: Body) => [l.source, l.target]))] as string[]
const archNodes = (b: Body): string[] => ids(b.services)
const SIDES = ['L', 'R', 'T', 'B']
const domainItems = (b: Body): [string, number][] => (b.domains ?? []).flatMap((d: Body) => indexes(d.items).map(index => [d.name, index] as [string, number]))

const ACTIONS: Record<string, Action[]> = {
  flowchart: graphActions(false),
  agentflow: graphActions(false),
  swimlane: graphActions(true),
  state: [
    { name: 'add state with transition', candidates: (b, s) => rotate(stateIds(b), s.seed).map(from => { const id = s.fresh('Agent'); return [{ kind: 'add_state', id, label: s.label }, { kind: 'add_transition', from, to: id }] }) },
    { name: 'rename label', candidates: (b, s) => rotate(stateIds(b), s.seed).map(id => [{ kind: 'set_state_label', id, label: s.label }]) },
    { name: 'add transition', candidates: (b, s) => pairs(stateIds(b), s.seed).map(([from, to]) => [{ kind: 'add_transition', from, to, label: 'on error' }]) },
    { name: 'retarget transition', candidates: (b, s) => rotate(indexes(b.transitions), s.seed).flatMap(i => { const t = b.transitions[i]; return rotate(stateIds(b).filter(x => x !== t.to && x !== t.from), s.seed, 1).map(to => [{ kind: 'remove_transition', index: i }, { kind: 'add_transition', from: t.from, to, ...(t.label ? { label: t.label } : {}) }]) }) },
    { name: 'change direction', candidates: b => [[{ kind: 'set_direction', direction: flip(b.direction) }]] },
    { name: 'delete state', candidates: (b, s) => rotate(stateIds(b), s.seed).map(id => [{ kind: 'remove_state', id }]) },
    { name: 'style state', candidates: (b, s) => rotate(stateIds(b), s.seed).map(id => [{ kind: 'set_state_style', id, style: STYLE }]) },
    { name: 'add note', candidates: (b, s) => rotate(stateIds(b), s.seed + 2).map(target => [{ kind: 'add_note', target, text: s.label }]) },
  ],
  sequence: [
    { name: 'add participant with message', candidates: (b, s) => rotate(seqParticipants(b), s.seed).map(from => { const id = s.fresh('Agent'); return [{ kind: 'add_participant', id, label: s.label }, { kind: 'add_message', from, to: id, text: s.label }] }) },
    { name: 'rename label', candidates: (b, s) => rotate(indexes(b.messages), s.seed).map(index => [{ kind: 'set_message_text', index, text: s.label }]) },
    { name: 'add message', candidates: (b, s) => pairs(seqParticipants(b), s.seed).map(([from, to]) => [{ kind: 'add_message', from, to, text: s.label, style: 'async' }]) },
    { name: 'retarget message', candidates: (b, s) => rotate(indexes(b.messages), s.seed).flatMap(index => { const m = b.messages[index]; return rotate(seqParticipants(b).filter(p => p !== m.to && p !== m.from), s.seed, 1).map(to => [{ kind: 'remove_message', index }, { kind: 'add_message', from: m.from, to, text: m.text ?? s.label, index }]) }) },
    { name: 'rename participant', candidates: (b, s) => rotate(seqParticipants(b), s.seed).map(id => [{ kind: 'set_participant_label', id, label: s.label }]) },
    { name: 'delete message', candidates: (b, s) => rotate(indexes(b.messages), s.seed).map(index => [{ kind: 'remove_message', index }]) },
    { name: 'add note', candidates: (b, s) => rotate(seqParticipants(b), s.seed).map(id => [{ kind: 'add_note', position: 'right of', actorIds: [id], text: s.label }]) },
  ],
  class: [
    { name: 'add class with relation', candidates: (b, s) => rotate(ids(b.classes), s.seed).map(from => { const id = s.fresh('Agent'); return [{ kind: 'add_class', id, members: ['+id: String', '+run()'] }, { kind: 'add_relation', from, to: id, relKind: 'association' }] }) },
    { name: 'add member', candidates: (b, s) => rotate(ids(b.classes), s.seed).map(c => [{ kind: 'add_member', class: c, text: '+status: String' }]) },
    { name: 'add relation', candidates: (b, s) => pairs(ids(b.classes), s.seed).map(([from, to]) => [{ kind: 'add_relation', from, to, relKind: 'dependency', label: 'uses' }]) },
    { name: 'retarget relation', candidates: (b, s) => rotate(indexes(b.relations), s.seed).flatMap(index => { const r = b.relations[index]; return rotate(ids(b.classes).filter(c => c !== r.to && c !== r.from), s.seed, 1).map(to => [{ kind: 'remove_relation', index }, { kind: 'add_relation', from: r.from, to, relKind: r.kind ?? 'association' }]) }) },
    { name: 'style class', candidates: (b, s) => rotate(ids(b.classes), s.seed).map(c => [{ kind: 'set_class_style', class: c, style: STYLE }]) },
    { name: 'delete class', candidates: (b, s) => rotate(ids(b.classes), s.seed).map(id => [{ kind: 'remove_class', id }]) },
    { name: 'rename class', candidates: (b, s) => rotate(ids(b.classes), s.seed).map(from => [{ kind: 'rename_class', from, to: s.fresh('Renamed') }]) },
  ],
  er: [
    { name: 'add entity with relation', candidates: (b, s) => rotate(ids(b.entities), s.seed).map(from => { const id = s.fresh('AGENT'); return [{ kind: 'add_entity', id, attributes: ['string id PK', 'string status'] }, { kind: 'add_relation', from, to: id, leftCard: 'one-only', rightCard: 'zero-or-many', label: 'has' }] }) },
    { name: 'add attribute', candidates: (b, s) => rotate(ids(b.entities), s.seed).map(entity => [{ kind: 'add_attribute', entity, text: 'string note' }]) },
    { name: 'add relation', candidates: (b, s) => pairs(ids(b.entities), s.seed).map(([from, to]) => [{ kind: 'add_relation', from, to, leftCard: 'zero-or-one', rightCard: 'one-or-many', label: 'refers' }]) },
    { name: 'retarget relation', candidates: (b, s) => rotate(indexes(b.relations), s.seed).flatMap(index => { const r = b.relations[index]; return rotate(ids(b.entities).filter(e => e !== r.to && e !== r.from), s.seed, 1).map(to => [{ kind: 'remove_relation', index }, { kind: 'add_relation', from: r.from, to, leftCard: r.leftCard, rightCard: r.rightCard, ...(r.label ? { label: r.label } : {}) }]) }) },
    { name: 'change direction', candidates: b => [[{ kind: 'set_direction', direction: flip(b.direction) }]] },
    { name: 'delete entity', candidates: (b, s) => rotate(ids(b.entities), s.seed).map(id => [{ kind: 'remove_entity', id }]) },
    { name: 'rename label', candidates: (b, s) => rotate(ids(b.entities), s.seed).map(entity => [{ kind: 'set_entity_label', entity, label: s.label }]) },
  ],
  requirement: [
    { name: 'add requirement with relation', candidates: (b, s) => rotate(ids(b.elements, 'name'), s.seed).map(src => { const name = s.fresh('agent_req'); return [{ kind: 'add_requirement', requirement: { name, type: b.requirements?.[0]?.type ?? 'Requirement', requirementId: name, text: s.label, risk: 'Medium', verifyMethod: 'Test' } }, { kind: 'add_relation', relation: { type: 'satisfies', src, dst: name } }] }) },
    { name: 'rename label', candidates: (b, s) => rotate(ids(b.requirements, 'name'), s.seed).map(id => [{ kind: 'update_requirement', id, changes: { text: s.label } }]) },
    { name: 'add relation', candidates: (b, s) => rotate(ids(b.elements, 'name'), s.seed).flatMap(src => rotate(ids(b.requirements, 'name'), s.seed, 1).map(dst => [{ kind: 'add_relation', relation: { type: 'verifies', src, dst } }])) },
    { name: 'retarget relation', candidates: (b, s) => rotate(b.relations ?? [], s.seed).flatMap((r: Body) => rotate(ids(b.requirements, 'name').filter(n => n !== r.dst), s.seed, 1).map(dst => [{ kind: 'remove_relation', id: r.id }, { kind: 'add_relation', relation: { type: r.type, src: r.src, dst } }])) },
    { name: 'change direction', candidates: b => [[{ kind: 'set_direction', direction: flip(b.direction) }]] },
    { name: 'delete node', candidates: (b, s) => rotate(ids(b.requirements, 'name'), s.seed).map(id => [{ kind: 'remove_node', id, cascade: true }]) },
    { name: 'style node', candidates: (b, s) => rotate(ids(b.requirements, 'name'), s.seed).map(id => [{ kind: 'set_node_style', id, style: STYLE }]) },
  ],
  c4: [
    { name: 'add element with relationship', candidates: (b, s) => rotate(ids(b.elements), s.seed).map(from => { const id = s.fresh('agent'); return [{ kind: 'add_element', element: { id, label: s.label, kind: 'system' } }, { kind: 'add_relationship', relationship: { from, to: id, label: 'Uses' } }] }) },
    { name: 'rename label', candidates: (b, s) => rotate(ids(b.elements), s.seed).map(id => [{ kind: 'update_element', id, changes: { label: s.label } }]) },
    { name: 'add relationship', candidates: (b, s) => pairs(ids(b.elements), s.seed).map(([from, to]) => [{ kind: 'add_relationship', relationship: { from, to, label: 'Reads' } }]) },
    { name: 'retarget relationship', candidates: (b, s) => rotate(b.relationships ?? [], s.seed).flatMap((r: Body) => rotate(ids(b.elements).filter(e => e !== r.to && e !== r.from), s.seed, 1).map(to => [{ kind: 'remove_relationship', id: r.id }, { kind: 'add_relationship', relationship: { from: r.from, to, label: r.label ?? 'Uses' } }])) },
    { name: 'set title', candidates: (_b, s) => [[{ kind: 'set_title', title: s.label }]] },
    { name: 'delete element', candidates: (b, s) => rotate(ids(b.elements), s.seed).map(id => [{ kind: 'remove_element', id, cascade: true }]) },
  ],
  architecture: [
    { name: 'add service with edge', candidates: (b, s) => rotate(archNodes(b), s.seed).map(from => { const id = s.fresh('agent'), group = b.services.find((x: Body) => x.id === from)?.parentId; return [{ kind: 'add_service', id, label: s.label, icon: 'server', ...(group ? { group } : {}) }, { kind: 'add_edge', from, to: id, fromSide: 'R', toSide: 'L' }] }) },
    { name: 'rename label', candidates: (b, s) => rotate(archNodes(b), s.seed).map(id => [{ kind: 'set_service_label', id, label: s.label }]) },
    { name: 'add edge', candidates: (b, s) => pairs(archNodes(b), s.seed).map(([from, to], k) => [{ kind: 'add_edge', from, to, fromSide: SIDES[(s.seed + k) % 4], toSide: SIDES[(s.seed + k + 2) % 4] }]) },
    { name: 'retarget edge', candidates: (b, s) => rotate(indexes(b.edges), s.seed).flatMap(index => rotate(archNodes(b).filter(n => n !== b.edges[index].target.id && n !== b.edges[index].source.id), s.seed, 1).map(to => [{ kind: 'update_edge', index, to }])) },
    { name: 'set title', candidates: (_b, s) => [[{ kind: 'set_title', title: s.label }]] },
    { name: 'delete service', candidates: (b, s) => rotate(archNodes(b), s.seed).map(id => [{ kind: 'remove_service', id }]) },
  ],
  block: [
    { name: 'add block with edge', candidates: (b, s) => rotate(ids(blocks(b)), s.seed).map(from => { const id = s.fresh('agent'); return [{ kind: 'add_block', block: { id, label: s.label } }, { kind: 'add_edge', from, to: id }] }) },
    { name: 'rename label', candidates: (b, s) => rotate(ids(blocks(b)), s.seed).map(id => [{ kind: 'update_block', id, changes: { label: s.label } }]) },
    { name: 'add edge', candidates: (b, s) => pairs(ids(blocks(b)), s.seed).map(([from, to]) => [{ kind: 'add_edge', from, to, label: 'on error' }]) },
    { name: 'retarget edge', candidates: (b, s) => rotate(b.edges ?? [], s.seed).flatMap((e: Body) => rotate(ids(blocks(b)).filter(x => x !== e.end && x !== e.start), s.seed, 1).map(to => [{ kind: 'remove_edge', id: e.id }, { kind: 'add_edge', from: e.start, to }])) },
    { name: 'style block', candidates: (b, s) => rotate(ids(blocks(b)), s.seed).map(id => [{ kind: 'set_node_style', id, style: STYLE }]) },
    { name: 'delete block', candidates: (b, s) => rotate(ids(blocks(b)), s.seed).map(id => [{ kind: 'remove_block', id, cascade: true }]) },
    { name: 'set columns', candidates: b => [[{ kind: 'set_columns', columns: Math.max(2, (b.root.columns ?? 1) + 1) }]] },
  ],
  usecase: [
    { name: 'add use case with relationship', candidates: (b, s) => rotate(ids((b.nodes ?? []).filter((n: Body) => n.kind === 'actor')), s.seed).map(from => { const id = s.fresh('agent'); return [{ kind: 'add_usecase', id, label: s.label }, { kind: 'add_relationship', from, to: id }] }) },
    { name: 'rename label', candidates: (b, s) => rotate(ids(b.nodes), s.seed).map(id => [{ kind: 'set_label', id, label: s.label }]) },
    { name: 'add relationship', candidates: (b, s) => pairs(ids(b.nodes), s.seed).map(([from, to]) => [{ kind: 'add_relationship', from, to }]) },
    { name: 'retarget relationship', candidates: (b, s) => rotate(b.relationships ?? [], s.seed).flatMap((r: Body) => rotate(ids(b.nodes).filter(n => n !== r.target && n !== r.source), s.seed, 1).map(to => [{ kind: 'remove_relationship', id: r.id }, { kind: 'add_relationship', from: r.source, to }])) },
    { name: 'change direction', candidates: b => [[{ kind: 'set_direction', direction: flip(b.direction) }]] },
    { name: 'delete node', candidates: (b, s) => rotate(ids(b.nodes), s.seed).map(id => [{ kind: 'remove_node', id, cascade: true }]) },
  ],
  mindmap: [
    { name: 'add node', candidates: (b, s) => rotate(ids(tree(b.root)), s.seed).map(parent => [{ kind: 'add_node', id: s.label, label: s.label, parent }]) },
    { name: 'rename label', candidates: (b, s) => rotate(ids(tree(b.root)).slice(1), s.seed).map(id => [{ kind: 'set_shape', id, shape: 'rounded' }, { kind: 'set_label', id, label: s.label }]) },
    { name: 'move node', candidates: (b, s) => pairs(ids(tree(b.root)).slice(1), s.seed).map(([id, parent]) => [{ kind: 'move_node', id, parent }]) },
    { name: 'change shape', candidates: (b, s) => rotate(ids(tree(b.root)).slice(1), s.seed).map(id => [{ kind: 'set_shape', id, shape: 'hexagon' }]) },
    { name: 'delete node', candidates: (b, s) => rotate(ids(tree(b.root)).slice(1), s.seed).map(id => [{ kind: 'remove_node', id, recursive: true }]) },
  ],
  timeline: [
    { name: 'add period', candidates: (b, s) => rotate(indexes(b.sections), s.seed).map(sectionIndex => [{ kind: 'add_period', sectionIndex, label: String(2030 + s.index), events: [s.label] }]) },
    { name: 'rename label', candidates: (b, s) => rotate(periods(b), s.seed).map(([sectionIndex, periodIndex]) => [{ kind: 'set_period_label', sectionIndex, periodIndex, label: s.label }]) },
    { name: 'add event', candidates: (b, s) => rotate(periods(b), s.seed).map(([sectionIndex, periodIndex]) => [{ kind: 'add_event', sectionIndex, periodIndex, text: s.label }]) },
    { name: 'move period', candidates: (b, s) => rotate(periods(b), s.seed).map(([sectionIndex, periodIndex]) => [{ kind: 'move_period', fromSection: sectionIndex, fromIndex: periodIndex, toSection: sectionIndex, toIndex: 0 }]) },
    { name: 'set title', candidates: (_b, s) => [[{ kind: 'set_title', title: s.label }]] },
    { name: 'delete period', candidates: (b, s) => rotate(periods(b), s.seed).map(([sectionIndex, periodIndex]) => [{ kind: 'remove_period', sectionIndex, periodIndex }]) },
  ],
  gantt: [
    { name: 'add task', candidates: (b, s) => rotate(indexes(b.sections), s.seed).map(sectionIndex => [{ kind: 'add_task', sectionIndex, label: s.label, end: '2d' }]) },
    { name: 'rename task', candidates: (b, s) => rotate(sectionTasks(b), s.seed).map(([sectionIndex, taskIndex]) => [{ kind: 'rename_task', sectionIndex, taskIndex, label: s.label }]) },
    { name: 'add section', candidates: (_b, s) => [[{ kind: 'add_section', label: s.label }]] },
    { name: 'move task', candidates: (b, s) => rotate(sectionTasks(b), s.seed).map(([si, ti]) => [{ kind: 'move_task', fromSection: si, fromIndex: ti, toSection: (si + 1) % b.sections.length, toIndex: 0 }]) },
    { name: 'set status', candidates: (b, s) => rotate(sectionTasks(b), s.seed).map(([sectionIndex, taskIndex]) => [{ kind: 'set_task_status', sectionIndex, taskIndex, status: 'done' }]) },
    { name: 'delete task', candidates: (b, s) => rotate(sectionTasks(b), s.seed).map(([sectionIndex, taskIndex]) => [{ kind: 'remove_task', sectionIndex, taskIndex }]) },
    { name: 'set title', candidates: (_b, s) => [[{ kind: 'set_title', title: s.label }]] },
  ],
  journey: [
    { name: 'add task', candidates: (b, s) => rotate(indexes(b.sections), s.seed).map(sectionIndex => [{ kind: 'add_task', sectionIndex, text: s.label, score: 3, actors: ['Me'] }]) },
    { name: 'rename task', candidates: (b, s) => rotate(sectionTasks(b), s.seed).map(([sectionIndex, taskIndex]) => [{ kind: 'set_task_text', sectionIndex, taskIndex, text: s.label }]) },
    { name: 'add section', candidates: (_b, s) => [[{ kind: 'add_section', label: s.label }]] },
    { name: 'move task', candidates: (b, s) => rotate(sectionTasks(b), s.seed).map(([si, ti]) => [{ kind: 'move_task', fromSection: si, fromIndex: ti, toSection: (si + 1) % b.sections.length, toIndex: 0 }]) },
    { name: 'set score', candidates: (b, s) => rotate(sectionTasks(b), s.seed).map(([sectionIndex, taskIndex]) => [{ kind: 'set_task_score', sectionIndex, taskIndex, score: 1 + (s.seed % 5) }]) },
    { name: 'delete task', candidates: (b, s) => rotate(sectionTasks(b), s.seed).map(([sectionIndex, taskIndex]) => [{ kind: 'remove_task', sectionIndex, taskIndex }]) },
  ],
  kanban: [
    { name: 'add task', candidates: (b, s) => rotate(ids(b.columns), s.seed).map(column => [{ kind: 'add_task', column, id: s.fresh('agent'), label: s.label }]) },
    { name: 'rename task', candidates: (b, s) => rotate(kanbanTasks(b), s.seed).map(id => [{ kind: 'set_task_label', id, label: s.label }]) },
    { name: 'add column', candidates: (_b, s) => [[{ kind: 'add_column', id: s.fresh('col'), label: s.label }]] },
    { name: 'move task', candidates: (b, s) => rotate(kanbanTasks(b), s.seed).flatMap(id => rotate(ids(b.columns), s.seed + 1, 2).map(column => [{ kind: 'move_task', id, column }])) },
    { name: 'delete task', candidates: (b, s) => rotate(kanbanTasks(b), s.seed).map(id => [{ kind: 'remove_task', id }]) },
  ],
  gitgraph: [
    { name: 'commit', candidates: (_b, s) => [[{ kind: 'append_commit', message: s.label }]] },
    { name: 'branch and commit', candidates: (_b, s) => { const name = s.fresh('agent'); return [[{ kind: 'create_branch', name }, { kind: 'append_commit', message: s.label }]] } },
    { name: 'merge', candidates: (b, s) => rotate(ids(b.branches, 'name').filter(n => n !== b.mainBranchName), s.seed).map(name => [{ kind: 'checkout_branch', name: b.mainBranchName ?? 'main' }, { kind: 'merge_branch', name }]) },
    { name: 'rename message', candidates: (b, s) => rotate(ids(b.commits), s.seed).map(id => [{ kind: 'set_commit_message', id, message: s.label }]) },
    { name: 'tag commit', candidates: (b, s) => rotate(ids(b.commits), s.seed).map(id => [{ kind: 'set_commit_tags', id, tags: [`v${s.index}.0`] }]) },
    { name: 'highlight commit', candidates: (b, s) => rotate(ids(b.commits), s.seed).map(id => [{ kind: 'set_commit_type', id, type: 'HIGHLIGHT' }]) },
  ],
  zenuml: [
    { name: 'add message', candidates: (b, s) => pairs(zenParticipants(b), s.seed).map(([from, to]) => [{ kind: 'insert_statement', statement: { kind: 'message', id: s.fresh('agent'), from, to, label: s.label, reply: false } }]) },
    { name: 'rename label', candidates: (b, s) => rotate(zenMessages(b), s.seed).map((m: Body) => [{ kind: 'set_statement', id: m.id, statement: { ...m, label: s.label } }]) },
    { name: 'add participant with message', candidates: (b, s) => rotate(zenParticipants(b), s.seed).map(from => { const id = s.fresh('Agent'); return [{ kind: 'upsert_participant', participant: { id, label: id, annotations: [] } }, { kind: 'insert_statement', statement: { kind: 'message', id: s.fresh('m'), from, to: id, label: s.label, reply: false } }] }) },
    { name: 'retarget message', candidates: (b, s) => rotate(zenMessages(b), s.seed).flatMap((m: Body) => rotate(zenParticipants(b).filter(p => p !== m.to && p !== m.from), s.seed, 1).map(to => [{ kind: 'set_statement', id: m.id, statement: { ...m, to } }])) },
    { name: 'set title', candidates: (_b, s) => [[{ kind: 'set_title', title: s.label }]] },
    { name: 'delete message', candidates: (b, s) => rotate(zenMessages(b), s.seed).map((m: Body) => [{ kind: 'remove_statement', id: m.id }]) },
  ],
  sankey: [
    { name: 'add link', candidates: (b, s) => rotate(sankeyNodes(b), s.seed).map(target => [{ kind: 'add_link', source: s.label, target, value: 5 + (s.seed % 20) }]) },
    { name: 'change value', candidates: (b, s) => rotate(b.links ?? [], s.seed).map((l: Body) => [{ kind: 'set_link_value', source: l.source, target: l.target, value: Number((l.value * 1.5).toFixed(3)) }]) },
    { name: 'rename node', candidates: (b, s) => rotate(sankeyNodes(b), s.seed).map(from => [{ kind: 'rename_node', from, to: `${s.label} ${s.index}` }]) },
    { name: 'delete link', candidates: (b, s) => rotate(b.links ?? [], s.seed).map((l: Body) => [{ kind: 'remove_link', source: l.source, target: l.target }]) },
  ],
  xychart: [
    { name: 'change data point', candidates: (b, s) => rotate(indexes(b.series), s.seed).flatMap(seriesIndex => rotate(indexes(b.series[seriesIndex].values), s.seed, 1).map(index => [{ kind: 'set_data_point', seriesIndex, index, value: Number(b.series[seriesIndex].values[index]) * 1.25 }])) },
    { name: 'add series', candidates: b => { const n = b.series?.[0]?.values?.length ?? b.xAxis?.categories?.length ?? 0; return n ? [[{ kind: 'add_series', kind2: 'line', values: (b.series?.[0]?.values ?? Array(n).fill(1)).map((v: number) => Number(v) * 0.8) }]] : [] } },
    { name: 'set title', candidates: (_b, s) => [[{ kind: 'set_title', title: s.label }]] },
    { name: 'flip orientation', candidates: b => [[{ kind: 'set_orientation', horizontal: !b.horizontal }]] },
    { name: 'delete series', candidates: (b, s) => (b.series?.length ?? 0) > 1 ? rotate(indexes(b.series), s.seed).map(index => [{ kind: 'remove_series', index }]) : [] },
  ],
  pie: [
    { name: 'add slice', candidates: (_b, s) => [[{ kind: 'add_slice', label: s.label, value: 10 + s.index }]] },
    { name: 'change value', candidates: (b, s) => rotate(ids(b.slices, 'label'), s.seed).map(label => [{ kind: 'set_slice_value', label, value: 42 + s.index }]) },
    { name: 'rename slice', candidates: (b, s) => rotate(ids(b.slices, 'label'), s.seed).map(from => [{ kind: 'rename_slice', from, to: `${s.label} ${s.index}` }]) },
    { name: 'set title', candidates: (_b, s) => [[{ kind: 'set_title', title: s.label }]] },
    { name: 'delete slice', candidates: (b, s) => (b.slices?.length ?? 0) > 1 ? rotate(ids(b.slices, 'label'), s.seed).map(label => [{ kind: 'remove_slice', label }]) : [] },
  ],
  quadrant: [
    { name: 'add point', candidates: (_b, s) => [[{ kind: 'add_point', label: s.label, x: ((s.seed % 9) + 1) / 10, y: (((s.seed >> 4) % 9) + 1) / 10 }]] },
    { name: 'move point', candidates: (b, s) => rotate(ids(b.points, 'label'), s.seed).map(label => [{ kind: 'move_point', label, x: 0.25, y: 0.75 }]) },
    { name: 'rename point', candidates: (b, s) => rotate(ids(b.points, 'label'), s.seed).map(from => [{ kind: 'rename_point', from, to: `${s.label} ${s.index}` }]) },
    { name: 'set title', candidates: (_b, s) => [[{ kind: 'set_title', title: s.label }]] },
    { name: 'delete point', candidates: (b, s) => rotate(ids(b.points, 'label'), s.seed).map(label => [{ kind: 'remove_point', label }]) },
  ],
  radar: [
    { name: 'change value', candidates: (b, s) => rotate(ids(b.curves), s.seed).flatMap(curve => rotate(ids(b.axes), s.seed, 1).map(axis => [{ kind: 'set_curve_value', curve, axis, value: Math.max(b.min ?? 0, Math.round(((b.max ?? 100) - (b.min ?? 0)) * 0.6 + (b.min ?? 0))) }])) },
    { name: 'add axis', candidates: (_b, s) => [[{ kind: 'add_axis', id: s.fresh('agent'), label: s.label }]] },
    { name: 'rename axis', candidates: (b, s) => rotate(ids(b.axes), s.seed).map(id => [{ kind: 'set_axis_label', id, label: s.label }]) },
    { name: 'add curve', candidates: (b, s) => [[{ kind: 'add_curve', id: s.fresh('agent'), label: s.label, values: ids(b.axes).map((_, i) => Math.round(((b.max ?? 100) - (b.min ?? 0)) * (0.3 + 0.1 * (i % 5)) + (b.min ?? 0))) }]] },
    { name: 'set title', candidates: (_b, s) => [[{ kind: 'set_title', title: s.label }]] },
    { name: 'delete curve', candidates: (b, s) => (b.curves?.length ?? 0) > 1 ? rotate(ids(b.curves), s.seed).map(id => [{ kind: 'remove_curve', id }]) : [] },
  ],
  packet: [
    { name: 'add field', candidates: (_b, s) => [[{ kind: 'add_field', label: s.label, bits: 8 }]] },
    { name: 'rename field', candidates: (b, s) => rotate(indexes(b.fields), s.seed).map(index => [{ kind: 'set_field_label', index, label: s.label }]) },
    { name: 'set title', candidates: (_b, s) => [[{ kind: 'set_title', title: s.label }]] },
    { name: 'delete field', candidates: b => (b.fields?.length ?? 0) > 1 ? [[{ kind: 'remove_field', index: b.fields.length - 1 }]] : [] },
  ],
  eventmodeling: [
    { name: 'add frame', candidates: (b, s) => { const n = (b.frames?.length ?? 0) + 1; return [[{ kind: 'insert_frame', frame: { id: String(Math.max(n, ...ids(b.frames).map(Number).filter(Number.isFinite)) + 1).padStart(2, '0'), reset: false, type: ['command', 'event', 'readmodel', 'ui'][s.index % 4], entity: s.label.replaceAll(' ', ''), sources: [] } }]] } },
    { name: 'rename frame', candidates: (b, s) => rotate(b.frames ?? [], s.seed).map((f: Body) => [{ kind: 'set_frame', id: f.id, frame: { ...f, entity: s.label.replaceAll(' ', '') } }]) },
    { name: 'move frame', candidates: (b, s) => rotate(ids(b.frames), s.seed).map(id => [{ kind: 'move_frame', id, index: 0 }]) },
    { name: 'set title', candidates: (_b, s) => [[{ kind: 'set_title', title: s.label }]] },
    { name: 'delete frame', candidates: (b, s) => rotate(ids(b.frames), s.seed).map(id => [{ kind: 'remove_frame', id }]) },
  ],
  treemap: [
    { name: 'add node', candidates: (b, s) => rotate(ids((b.nodes ?? []).filter((n: Body) => n.value === undefined)), s.seed).map(parentId => [{ kind: 'add_node', label: s.label, value: 10 + s.index, parentId }]) },
    { name: 'rename label', candidates: (b, s) => rotate(ids(b.nodes), s.seed).map(id => [{ kind: 'set_label', id, label: s.label }]) },
    { name: 'change value', candidates: (b, s) => rotate(ids((b.nodes ?? []).filter((n: Body) => n.value !== undefined)), s.seed).map(id => [{ kind: 'set_value', id, value: 30 + s.index }]) },
    { name: 'set title', candidates: (_b, s) => [[{ kind: 'set_title', title: s.label }]] },
    { name: 'delete node', candidates: (b, s) => rotate(ids((b.nodes ?? []).filter((n: Body) => n.value !== undefined)), s.seed).map(id => [{ kind: 'remove_node', id }]) },
  ],
  treeview: [
    { name: 'add node', candidates: (b, s) => rotate(ids((b.nodes ?? []).filter((n: Body) => n.nodeType !== 'file')), s.seed).map(parentId => [{ kind: 'add_node', label: `${s.label.toLowerCase().replaceAll(' ', '-')}.ts`, parentId, nodeType: 'file' }]) },
    { name: 'rename label', candidates: (b, s) => rotate(ids(b.nodes), s.seed).map(id => [{ kind: 'set_label', id, label: s.label }]) },
    { name: 'describe node', candidates: (b, s) => rotate(ids(b.nodes), s.seed).map(id => [{ kind: 'set_description', id, description: s.label }]) },
    { name: 'move node', candidates: (b, s) => pairs(ids(b.nodes), s.seed).map(([id, parentId]) => [{ kind: 'move_node', id, parentId }]) },
    { name: 'delete node', candidates: (b, s) => rotate(ids(b.nodes), s.seed).map(id => [{ kind: 'remove_node', id }]) },
  ],
  ishikawa: [
    { name: 'add cause', candidates: (b, s) => rotate(ids(b.nodes), s.seed).map(parentId => [{ kind: 'add_cause', label: s.label, ...(parentId === 'effect' ? {} : { parentId }) }]) },
    { name: 'rename label', candidates: (b, s) => rotate(ids(b.nodes).filter(id => id !== 'effect'), s.seed).map(id => [{ kind: 'set_label', id, label: s.label }]) },
    { name: 'move cause', candidates: (b, s) => pairs(ids(b.nodes).filter(id => id !== 'effect'), s.seed).map(([id, parentId]) => [{ kind: 'move_cause', id, parentId }]) },
    { name: 'set effect', candidates: (_b, s) => [[{ kind: 'set_effect', label: s.label }]] },
    { name: 'delete cause', candidates: (b, s) => rotate(ids(b.nodes).filter(id => id !== 'effect'), s.seed).map(id => [{ kind: 'remove_cause', id }]) },
  ],
  wardley: [
    { name: 'add component with dependency', candidates: (b, s) => rotate(ids(b.nodes), s.seed).map(source => { const id = s.label; return [{ kind: 'add_component', id, x: 20 + (s.seed % 60), y: 20 + ((s.seed >> 3) % 60) }, { kind: 'add_dependency', source, target: id }] }) },
    { name: 'move component', candidates: (b, s) => rotate(ids(b.nodes), s.seed).map(id => [{ kind: 'set_component_position', id, x: 10 + (s.seed % 80), y: 10 + ((s.seed >> 5) % 80) }]) },
    { name: 'add dependency', candidates: (b, s) => pairs(ids(b.nodes), s.seed).map(([source, target]) => [{ kind: 'add_dependency', source, target }]) },
    { name: 'evolve component', candidates: (b, s) => rotate(ids(b.nodes), s.seed).map(id => [{ kind: 'set_evolution', id, x: 75 }]) },
    { name: 'add note', candidates: (_b, s) => [[{ kind: 'add_note', text: s.label, x: 30, y: 70 }]] },
    { name: 'delete component', candidates: (b, s) => rotate(ids(b.nodes), s.seed).map(id => [{ kind: 'remove_component', id }]) },
  ],
  cynefin: [
    { name: 'add item', candidates: (b, s) => rotate(ids(b.domains, 'name'), s.seed).map(domain => [{ kind: 'add_item', domain, label: s.label }]) },
    { name: 'rename item', candidates: (b, s) => rotate(domainItems(b), s.seed).map(([domain, index]) => [{ kind: 'set_item', domain, index, label: s.label }]) },
    { name: 'add transition', candidates: (b, s) => pairs(ids(b.domains, 'name'), s.seed).map(([from, to]) => [{ kind: 'add_transition', from, to, label: s.label }]) },
    { name: 'set title', candidates: (_b, s) => [[{ kind: 'set_title', title: s.label }]] },
    { name: 'delete item', candidates: (b, s) => rotate(domainItems(b), s.seed).map(([domain, index]) => [{ kind: 'remove_item', domain, index }]) },
  ],
  venn: [
    { name: 'add set', candidates: (_b, s) => [[{ kind: 'set_subset', sets: [s.label.replaceAll(' ', '')], size: 8, label: s.label }]] },
    { name: 'rename set', candidates: (b, s) => rotate([...new Set((b.subsets ?? []).filter((x: Body) => x.sets.length === 1).map((x: Body) => x.sets[0]))] as string[], s.seed).map(from => [{ kind: 'rename_set', from, to: `${s.label.replaceAll(' ', '')}${s.index}` }]) },
    { name: 'resize subset', candidates: (b, s) => rotate(b.subsets ?? [], s.seed).map((x: Body) => [{ kind: 'set_subset', sets: x.sets, size: (x.size ?? 10) + 5 }]) },
    { name: 'set title', candidates: (_b, s) => [[{ kind: 'set_title', title: s.label }]] },
    { name: 'delete subset', candidates: (b, s) => rotate((b.subsets ?? []).filter((x: Body) => x.sets.length > 1), s.seed).map((x: Body) => [{ kind: 'remove_subset', sets: x.sets }]) },
  ],
  railroad: [
    { name: 'add rule', candidates: (b, s) => [[{ kind: 'add_rule', name: s.fresh('agent_rule'), definition: { type: 'sequence', items: [{ type: 'terminal', value: s.label }, { type: 'nonterminal', name: b.rules?.[0]?.name ?? 'value' }] } }], [{ kind: 'add_rule', name: s.fresh('agent_rule'), definition: { type: 'terminal', value: s.label } }]] },
    { name: 'replace rule', candidates: (b, s) => rotate(indexes(b.rules), s.seed).map(index => [{ kind: 'replace_rule', index, definition: { type: 'choice', alternatives: [b.rules[index].definition, { type: 'terminal', value: s.label }] } }]) },
    { name: 'set title', candidates: (_b, s) => [[{ kind: 'set_title', title: s.label }]] },
    { name: 'delete rule', candidates: b => (b.rules?.length ?? 0) > 1 ? [[{ kind: 'remove_rule', index: b.rules.length - 1 }]] : [] },
  ],
}

interface Coverage { diagrams: number; withSequence: number; steps: number; reasons: Record<string, number>; actions: Record<string, number> }

const renders = (source: string): string | undefined => {
  try {
    const parsed = parseRegisteredMermaid(source)
    if (!parsed.ok) return 'does not parse'
    renderMermaidSVG(source, { embedFontImport: false })
    return undefined
  } catch (error) { return `render throws: ${String((error as Error)?.message ?? error).split('\n')[0]!.slice(0, 80)}` }
}

let diagrams = await realDiagrams()
if (quick) diagrams = diagrams.filter((_, i) => i % 8 === 0)
const coverage: Record<string, Coverage> = {}
const lines: string[] = []
for (const diagram of diagrams) {
  const parsed = parseRegisteredMermaid(diagram.source)
  const family = parsed.ok ? parsed.value.kind : (diagram.family ?? 'unknown')
  if (!only(family)) continue
  const cov = coverage[family] ??= { diagrams: 0, withSequence: 0, steps: 0, reasons: {}, actions: {} }
  cov.diagrams++
  const fail = (reason: string) => { cov.reasons[reason] = (cov.reasons[reason] ?? 0) + 1 }
  if (!parsed.ok) { fail('source does not parse in Agentic Mermaid'); continue }
  const before = renders(diagram.source)
  if (before) { fail(`source ${before}`); continue }
  const actions = ACTIONS[family]
  if (!actions) { fail('no edit planner for this family'); continue }
  // Syntax outside the typed model parses to an opaque body, whose
  // source-preserving edits are bounded to relabelling and renaming.
  if (parsed.value.body.kind === 'opaque') { fail('opaque body (syntax outside the typed model): source-preserving edits are limited to set_label and rename_node'); continue }
  const steps = [diagram.source]
  let current = parsed.value
  const used = new Set<string>()
  let previous = ''
  for (let index = 1; index <= wantedSteps; index++) {
    const seed = hash(`${diagram.id}#${index}`)
    const step: Step = {
      index, seed, label: LABELS[(seed + index) % LABELS.length]!,
      fresh: base => { let n = index, id = `${base}${n}`; while (used.has(id) || steps.at(-1)!.includes(id)) id = `${base}${++n}`; used.add(id); return id },
    }
    let applied = false
    // Prefer the scheduled action, then the others; the previous step's
    // action only when nothing else applies, so a sequence mixes edits.
    const order = actions.map((_, k) => actions[(index - 1 + k) % actions.length]!)
    for (const action of [...order.filter(a => a.name !== previous), ...order.filter(a => a.name === previous)]) {
      if (applied) break
      let batches: Batch[] = []
      try { batches = action.candidates(current.body, step) } catch { batches = [] }
      for (const ops of batches) {
        const result = applyOps({ source: steps.at(-1)!, ops, mode: 'source-preserving' })
        if (!result.ok || result.source === steps.at(-1)) { if (debug) console.error(family, action.name, JSON.stringify(ops).slice(0, 200), result.ok ? 'unchanged' : JSON.stringify(result.error).slice(0, 300)); continue }
        const broken = renders(result.source)
        if (broken) { if (debug) console.error(family, action.name, 'breaks rendering:', broken); continue }
        const next = parseRegisteredMermaid(result.source)
        if (!next.ok) continue
        steps.push(result.source)
        current = next.value
        cov.actions[action.name] = (cov.actions[action.name] ?? 0) + 1
        previous = action.name
        applied = true
        break
      }
    }
    if (!applied) break
  }
  if (steps.length < 2) { fail('no typed edit applied (every candidate refused or broke rendering)'); continue }
  if (steps.length - 1 < wantedSteps) fail(`stopped after ${steps.length - 1} of ${wantedSteps} edits (every remaining candidate refused)`)
  cov.withSequence++
  cov.steps += steps.length
  lines.push(JSON.stringify({ id: diagram.id, family, steps }))
}

mkdirSync(dirname(out), { recursive: true })
writeFileSync(out, lines.map(line => `${line}\n`).join(''))
const totals = Object.values(coverage).reduce((t, c) => ({ diagrams: t.diagrams + c.diagrams, withSequence: t.withSequence + c.withSequence, steps: t.steps + c.steps }), { diagrams: 0, withSequence: 0, steps: 0 })
writeFileSync(`${out}.coverage.json`, `${JSON.stringify({ wantedSteps, quick, totals, families: coverage }, null, 2)}\n`)
console.log(`${totals.withSequence}/${totals.diagrams} diagrams, ${totals.steps} sources -> ${out}`)
for (const [family, c] of Object.entries(coverage).sort()) console.log(`${family.padEnd(14)} ${String(c.withSequence).padStart(3)}/${String(c.diagrams).padEnd(3)} ${(c.steps / Math.max(1, c.withSequence)).toFixed(1)} sources/seq ${Object.entries(c.reasons).map(([r, n]) => `${n}x ${r}`).join('; ')}`)
