// G1a (plan §6, decision 25): the invariant gate over the real graph-kit
// diagrams and one-step variants of each, run per pipeline by the kit oracle
// (`bun eval/basalt/kit-oracle.ts`).
//
// For every source (the real diagram, the diagram with one added edge between
// two existing nodes, the diagram with one added isolated node) and every
// pipeline it requires:
//   - no render error: an error is a finding, never an output;
//   - content conserved: every node and container of the family's source
//     model is drawn exactly once (an SVG group with that data-id), and the
//     drawn relations (data-from/data-to) equal the model's relations as a
//     multiset; for Flowchart, Agentflow and Swimlane, each relation is drawn
//     with the model's arrowheads (its marker references) and each node's
//     group shows its label text;
//   - hard rubric metrics zero: the family rubric's hard metrics over the
//     public layout, and for Flowchart and State the route rubric's
//     (src/layout-rubric.ts HARD_METRICS) over the geometry the pipeline
//     placed;
//   - a certificate no worse than the same source's on the baseline pipeline
//     (passed, then unverified, then failed, then none), unless the source and
//     pipeline are listed with a reason in g1a-allow.json.
//
// The option matrix's sample runs again under each other option cell
// (option-matrix.ts, decision 35); a finding's id names its cell in brackets.
//
// Variants are written by the typed editing surface (mutatePreservingSource),
// so each is the authored source plus one local edit, read back as the same
// diagram plus the one added element. The expected content comes from the
// parsed model, never from a render.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { detectRegisteredFamilyFromFirstLine } from '../../src/agent/families.ts'
import type { RenderOptions } from '../../src/types.ts'
import { mermaidFirstLine } from '../../src/mermaid-source-wrapper.ts'
import { comparedText, type DrawnText } from '../../src/scene/drawn-content.ts'
import { positionResolvedFamily } from '../../src/positioning.ts'
import { resolveRenderRequestForExecution, resolvedRenderExecutionPlanOf } from '../../src/render-contract.ts'
import { positionedDrawnContent } from '../../src/scene/positioned.ts'
import { withRequestLocalCaches } from '../../src/shared/request-local.ts'

type Api = typeof import('../../src/agent/index.ts')
type ParsedDiagram = Extract<ReturnType<Api['parseRegisteredMermaid']>, { ok: true }>['value']
type Body = ParsedDiagram['body']

/** A real diagram's family: its recorded family, else the registered family
 * its own header names. A header no family reads throws: a diagram without a
 * family would drop out of every selection by family unseen. */
export function familyOf(diagram: { id: string; family?: string; source: string }): string {
  const family = diagram.family ?? detectRegisteredFamilyFromFirstLine(mermaidFirstLine(diagram.source))
  if (!family) throw new Error(`${diagram.id}: no registered family reads its header`)
  return family
}

/** What the model says must be drawn: identities and relations, and, where
 * the model states them, each relation's arrowheads (parallel to `edges`)
 * and each identity's label text. */
export interface ExpectedContent { ids: string[]; edges: Array<[string, string]>; heads?: Array<readonly [start: boolean, end: boolean]>; texts?: Map<string, Readonly<{ label: string; shown: readonly DrawnText[] }>> }

const decode = (value: string) => value.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, '&')
const attribute = (tag: string, name: string) => { const m = tag.match(new RegExp(`\\s${name}="([^"]*)"`)); return m ? decode(m[1]!) : undefined }

/** Roles of the SVG groups that draw a source identity (a node or a container). */
const IDENTITY_ROLES = new Set(['node', 'group', 'class-box', 'entity', 'service', 'junction'])
const RELATION_ROLES = new Set(['edge', 'relationship'])

/** The identities and relations an SVG draws, read from its data attributes,
 * each relation's arrowheads from its marker references (the ink, not the
 * `data-arrow-*` metadata), and the text each identity group holds. */
export function drawnContent(svg: string): { ids: Map<string, number>; edges: Array<[string, string]>; heads: Array<readonly [boolean, boolean]>; texts: Map<string, string[]> } {
  const ids = new Map<string, number>(), edges: Array<[string, string]> = [], heads: Array<readonly [boolean, boolean]> = [], texts = new Map<string, string[]>()
  // The open groups, each with the identity it draws (or undefined).
  const open: Array<string | undefined> = []
  for (const match of svg.matchAll(/<(\/?)(\w+)\b([^>]*?)(\/?)>|([^<]+)/g)) {
    const [, closing, tag, attrs, selfClosing, text] = match
    if (text !== undefined) {
      const owner = open.findLast(id => id !== undefined)
      if (owner !== undefined && text.trim()) texts.get(owner)!.push(decode(text))
      continue
    }
    if (tag === 'g' && closing) { open.pop(); continue }
    const role = attribute(attrs!, 'data-role')
    if (tag === 'g' && !selfClosing) {
      const id = role && IDENTITY_ROLES.has(role) ? attribute(attrs!, 'data-id') : undefined
      if (id !== undefined) { ids.set(id, (ids.get(id) ?? 0) + 1); if (!texts.has(id)) texts.set(id, []) }
      open.push(id)
    } else if (tag !== 'g' && role && RELATION_ROLES.has(role) && !closing) {
      const from = attribute(attrs!, 'data-from'), to = attribute(attrs!, 'data-to')
      if (from !== undefined && to !== undefined) { edges.push([from, to]); heads.push([attribute(attrs!, 'marker-start') !== undefined, attribute(attrs!, 'marker-end') !== undefined]) }
    }
  }
  return { ids, edges, heads, texts }
}

/** The texts the engine's content list holds for each item of `source`'s
 * layout (src/scene/drawn-content.ts), or undefined when it lists none. */
function listedTexts(source: string): Map<string, readonly DrawnText[]> | undefined {
  try {
    return withRequestLocalCaches(() => {
      const request = resolveRenderRequestForExecution(source, { embedFontImport: false }, 'svg')
      const list = positionedDrawnContent(request, positionResolvedFamily(resolvedRenderExecutionPlanOf(request).family.id, request))
      return list && new Map(list.items.map(item => [item.id, item.texts ?? []]))
    })
  } catch { return undefined }
}

type Graph = { nodes: Map<string, unknown>; edges: Array<{ source: string; target: string; style?: string }>; subgraphs: Array<{ id: string; children: unknown[] }> }
type StateNode = { id: string; states?: StateNode[]; transitions?: Array<{ from: string; to: string }>; regions?: Array<{ states: StateNode[]; transitions: Array<{ from: string; to: string }> }> }
/** Stands for a note: not an authored identity, so it compares as `*`. */
const NOTE = '\u0000note'
type Block = { id: string; type?: string; children?: Block[] }

/** The family model's identities and relations. Flowchart's invisible links
 * (`~~~`) place nodes and are not drawn, so they are not expected. State's
 * `[*]` pseudo-states are not authored identities. Block `space` cells are
 * layout gaps, not drawn blocks. */
export function expectedContent(body: Body, source?: string): ExpectedContent | undefined {
  const ids: string[] = [], edges: Array<[string, string]> = [], heads: Array<readonly [boolean, boolean]> = [], texts: NonNullable<ExpectedContent['texts']> = new Map()
  switch (body.kind) {
    case 'flowchart': case 'agentflow': case 'swimlane': {
      const graph = (body as unknown as { graph: Graph }).graph
      // An agentflow flow the author collapses (`id@{ view: "collapsed" }`) is
      // drawn as one node: its members are hidden and its links end at it.
      const metadata = (body as unknown as { metadata?: Map<string, { view?: string }> }).metadata
      const hiddenIn = new Map<string, string>()
      const hide = (group: Graph['subgraphs'][number], into: string) => {
        for (const id of (group as unknown as { nodeIds: string[] }).nodeIds) hiddenIn.set(id, into)
        for (const child of group.children as Graph['subgraphs']) { hiddenIn.set(child.id, into); hide(child, into) }
      }
      const visit = (groups: Graph['subgraphs']) => {
        for (const g of groups) {
          ids.push(g.id)
          if (metadata?.get(g.id)?.view === 'collapsed') hide(g, g.id)
          else visit(g.children as Graph['subgraphs'])
        }
      }
      visit(graph.subgraphs)
      ids.push(...[...graph.nodes.keys()].filter(id => !hiddenIn.has(id)))
      const shown = (id: string) => hiddenIn.get(id) ?? id
      for (const e of graph.edges as Array<Graph['edges'][number] & { hasArrowStart?: boolean; hasArrowEnd?: boolean }>) {
        if (e.style === 'invisible') continue
        const [from, to] = [shown(e.source), shown(e.target)]
        if (from === to && (hiddenIn.has(e.source) || hiddenIn.has(e.target))) continue
        edges.push([from, to]); heads.push([!!e.hasArrowStart, !!e.hasArrowEnd])
      }
      // Each label as the engine lists it from the source (its character
      // references and formatting read once, by its label parser); the
      // model's own label where there is no source.
      const listed = source === undefined ? undefined : listedTexts(source)
      for (const [id, node] of graph.nodes as Map<string, { label?: string }>) if (!hiddenIn.has(id) && node.label) texts.set(id, { label: node.label, shown: listed?.get(id) ?? [node.label] })
      break
    }
    case 'state': {
      const s = body as unknown as { states: StateNode[]; transitions: Array<{ from: string; to: string }>; notes?: Array<{ target: string }> }
      // A note on a state is drawn with a connector from the state.
      for (const note of s.notes ?? []) edges.push([note.target, NOTE])
      const visit = (states: StateNode[]) => {
        for (const state of states) {
          ids.push(state.id)
          for (const region of state.regions ?? []) { visit(region.states); for (const t of region.transitions) edges.push([t.from, t.to]) }
          visit(state.states ?? [])
          for (const t of state.transitions ?? []) edges.push([t.from, t.to])
        }
      }
      visit(s.states)
      for (const t of s.transitions) edges.push([t.from, t.to])
      break
    }
    case 'class': {
      const c = body as unknown as { classes: Array<{ id: string }>; relations: Array<{ from: string; to: string }>; notes?: Array<{ for?: string }> }
      ids.push(...c.classes.map(x => x.id))
      for (const r of c.relations) edges.push([r.from, r.to])
      // A note for a class is drawn with a connector from the class.
      for (const note of c.notes ?? []) if (note.for !== undefined) edges.push([note.for, NOTE])
      break
    }
    case 'er': {
      const e = body as unknown as { entities: Array<{ id: string }>; relations: Array<{ from: string; to: string }> }
      ids.push(...e.entities.map(x => x.id))
      for (const r of e.relations) edges.push([r.from, r.to])
      break
    }
    case 'c4': {
      // `source`/`target` are the drawn direction (Rel_Back reverses `from`/`to`).
      const c = body as unknown as { elements: Array<{ id: string }>; boundaries: Array<{ id: string }>; relationships: Array<{ source: string; target: string }> }
      ids.push(...c.elements.map(x => x.id), ...c.boundaries.map(x => x.id))
      for (const r of c.relationships) edges.push([r.source, r.target])
      break
    }
    case 'block': {
      const b = body as unknown as { root: Block; edges: Array<{ start: string; end: string }> }
      const visit = (blocks: Block[]) => { for (const block of blocks) { if (block.type !== 'space') ids.push(block.id); visit(block.children ?? []) } }
      visit(b.root.children ?? [])
      for (const e of b.edges) edges.push([e.start, e.end])
      break
    }
    case 'architecture': {
      const a = body as unknown as { services: Array<{ id: string }>; junctions: Array<{ id: string }>; groups: Array<{ id: string }>; edges: Array<{ source: { id: string }; target: { id: string } }> }
      ids.push(...a.services.map(x => x.id), ...a.junctions.map(x => x.id), ...a.groups.map(x => x.id))
      for (const e of a.edges) edges.push([e.source.id, e.target.id])
      break
    }
    case 'usecase': {
      const u = body as unknown as { nodes: Array<{ id: string }>; boundaries: Array<{ id: string }>; relationships: Array<{ source: string; target: string }>; notes?: Array<{ target?: string }> }
      ids.push(...u.nodes.map(x => x.id), ...u.boundaries.map(x => x.id))
      for (const r of u.relationships) edges.push([r.source, r.target])
      for (const note of u.notes ?? []) if (note.target !== undefined) edges.push([note.target, NOTE])
      break
    }
    default: return undefined
  }
  return { ids, edges, ...(heads.length === edges.length && heads.length ? { heads } : {}), ...(texts.size ? { texts } : {}) }
}

/** Content findings: an identity not drawn exactly once, or relations that
 * differ from the model's as a multiset. A relation endpoint that is not an
 * authored identity (State's start and end pseudo-states) compares as `*`. */
export function contentFindings(expected: ExpectedContent, svg: string): string[] {
  const drawn = drawnContent(svg), findings: string[] = []
  const known = new Set(expected.ids)
  for (const id of known) {
    const n = drawn.ids.get(id) ?? 0
    if (n !== 1) findings.push(`${id} drawn ${n} times`)
  }
  const key = ([from, to]: [string, string]) => `${known.has(from) ? from : '*'} -> ${known.has(to) ? to : '*'}`
  const tally = new Map<string, number>()
  for (const edge of expected.edges) tally.set(key(edge), (tally.get(key(edge)) ?? 0) + 1)
  for (const edge of drawn.edges) tally.set(key(edge), (tally.get(key(edge)) ?? 0) - 1)
  for (const [edge, n] of tally) if (n > 0) findings.push(`relation ${edge} missing ×${n}`); else if (n < 0) findings.push(`relation ${edge} extra ×${-n}`)
  // Arrowheads, among relations drawn as often as the model has them.
  if (expected.heads) {
    const mark = ([start, end]: readonly [boolean, boolean]) => start && end ? 'both arrowheads' : start ? 'a start arrowhead' : end ? 'an end arrowhead' : 'no arrowhead'
    const marked = new Map<string, number>()
    expected.edges.forEach((edge, at) => { if (tally.get(key(edge)) === 0) { const k = `${key(edge)} with ${mark(expected.heads![at]!)}`; marked.set(k, (marked.get(k) ?? 0) + 1) } })
    drawn.edges.forEach((edge, at) => { if (tally.get(key(edge)) === 0) { const k = `${key(edge)} with ${mark(drawn.heads[at]!)}`; marked.set(k, (marked.get(k) ?? 0) - 1) } })
    for (const [edge, n] of marked) if (n > 0) findings.push(`relation ${edge} not drawn ×${n}`)
  }
  // Label text, in the identity's own group (compared as the engine compares it).
  for (const [id, { label, shown }] of expected.texts ?? []) {
    const drawnText = comparedText((drawn.texts.get(id) ?? []).join(''), 'literal')
    if (drawn.ids.get(id) === 1 && shown.some(text => !drawnText.includes(comparedText(text)))) findings.push(`${id} does not show its text "${label}"`)
  }
  return findings
}

// ---------------------------------------------------------------- variants

const ISOLATED = 'g1aIsolated'
/** The two one-step edits of decision 25, written in each family's ops. */
function variantOps(body: Body, expected: ExpectedContent): Array<{ name: string; op: Record<string, unknown> }> {
  // Endpoints: the first and last authored nodes (not containers) at the
  // model's top level, so the edge needs no scope.
  let nodes: string[]
  switch (body.kind) {
    case 'flowchart': case 'agentflow': case 'swimlane': nodes = [...(body as unknown as { graph: Graph }).graph.nodes.keys()]; break
    case 'state': nodes = (body as unknown as { states: StateNode[] }).states.map(s => s.id); break
    case 'block': nodes = ((body as unknown as { root: Block }).root.children ?? []).filter(b => b.type !== 'space' && b.type !== 'composite').map(b => b.id); break
    case 'c4': nodes = (body as unknown as { elements: Array<{ id: string }> }).elements.map(e => e.id); break
    case 'architecture': nodes = (body as unknown as { services: Array<{ id: string }> }).services.map(s => s.id); break
    case 'usecase': nodes = (body as unknown as { nodes: Array<{ id: string }> }).nodes.map(n => n.id); break
    default: nodes = expected.ids
  }
  const from = nodes[0], to = nodes.at(-1)
  const edge: Record<string, unknown> | undefined = from === undefined || to === undefined || from === to ? undefined : {
    flowchart: { kind: 'add_edge', from, to }, agentflow: { kind: 'add_edge', from, to }, swimlane: { kind: 'add_edge', from, to },
    state: { kind: 'add_transition', from, to },
    class: { kind: 'add_relation', from, to, relKind: 'association' },
    er: { kind: 'add_relation', from, to, leftCard: 'one-only', rightCard: 'zero-or-many' },
    c4: { kind: 'add_relationship', relationship: { from, to, label: 'g1a' } },
    block: { kind: 'add_edge', from, to },
    architecture: { kind: 'add_edge', from, to, fromSide: 'R', toSide: 'L' },
    usecase: { kind: 'add_relationship', from, to },
  }[body.kind as string]
  const isolated: Record<string, unknown> | undefined = {
    flowchart: { kind: 'add_node', id: ISOLATED, label: 'isolated' }, agentflow: { kind: 'add_node', id: ISOLATED, label: 'isolated' },
    swimlane: { kind: 'add_node', id: ISOLATED, label: 'isolated' },
    state: { kind: 'add_state', id: ISOLATED },
    class: { kind: 'add_class', id: ISOLATED },
    er: { kind: 'add_entity', id: ISOLATED },
    c4: { kind: 'add_element', element: { id: ISOLATED, label: 'isolated', macro: 'System' } },
    block: { kind: 'add_block', block: { id: ISOLATED, label: 'isolated' } },
    architecture: { kind: 'add_service', id: ISOLATED, label: 'isolated' },
    usecase: { kind: 'add_usecase', id: ISOLATED, label: 'isolated' },
  }[body.kind as string]
  return [...edge ? [{ name: `+edge ${from}->${to}`, op: edge }] : [], ...isolated ? [{ name: `+node ${ISOLATED}`, op: isolated }] : []]
}

/** `expected` is absent when the family keeps the body opaque: the other checks still run. */
export interface G1aSource { id: string; family: string; source: string; expected?: ExpectedContent }
export interface Skipped { id: string; reason: string }

/** The real diagram and its one-step variants. A variant the editing surface
 * cannot write, or whose read-back is not the base model plus the one added
 * element, is skipped and reported (a tooling limit, not a render finding). */
export function g1aSources(api: Api, diagram: { id: string; family: string; source: string }): { sources: G1aSource[]; skipped: Skipped[] } {
  const parsed = api.parseRegisteredMermaid(diagram.source)
  const skipped: Skipped[] = []
  if (!parsed.ok) return { sources: [{ ...diagram }], skipped: [{ id: diagram.id, reason: `typed parse refused (${parsed.error.map(e => e.message).join('; ').slice(0, 120)}): content and variants not checked` }] }
  const expected = expectedContent(parsed.value.body, diagram.source)
  if (!expected) return { sources: [{ ...diagram }], skipped: [{ id: diagram.id, reason: `no content model for body ${parsed.value.body.kind}: content and variants not checked` }] }
  const sources: G1aSource[] = [{ id: diagram.id, family: diagram.family, source: diagram.source, expected }]
  for (const { name, op } of variantOps(parsed.value.body, expected)) {
    const id = `${diagram.id} ${name}`
    if (expected.ids.includes(ISOLATED)) { skipped.push({ id, reason: `${ISOLATED} already exists` }); continue }
    // The authored source plus one local edit; where the family edits only
    // canonically, its canonical serialization plus the edit.
    const preserved = api.mutatePreservingSource(parsed.value, op)
    const canonical = preserved.ok ? undefined : api.mutateChecked(parsed.value, op)
    const text = preserved.ok ? preserved.value.source : canonical?.ok ? api.serializeMermaid(canonical.value) : undefined
    if (text === undefined) { skipped.push({ id, reason: `edit refused: ${(canonical && !canonical.ok ? canonical.error : !preserved.ok ? preserved.error : undefined)?.message.slice(0, 160)}` }); continue }
    const reread = api.parseRegisteredMermaid(text)
    const next = reread.ok ? expectedContent(reread.value.body, text) : undefined
    const added = op.kind === 'add_edge' || op.kind === 'add_transition' || op.kind === 'add_relation' || op.kind === 'add_relationship'
    const want = added ? { ids: expected.ids, edges: expected.edges.length + 1 } : { ids: [...expected.ids, ISOLATED], edges: expected.edges.length }
    if (!next || next.edges.length !== want.edges || [...next.ids].sort().join('\n') !== [...want.ids].sort().join('\n')) {
      skipped.push({ id, reason: 'read-back is not the base model plus one element' })
      continue
    }
    sources.push({ id, family: diagram.family, source: text, expected: next })
  }
  return { sources, skipped }
}

// ---------------------------------------------------------------- checks

export type Status = 'passed' | 'unverified' | 'failed' | 'none' | 'error'
const RANK: Record<Status, number> = { passed: 0, unverified: 1, failed: 2, none: 3, error: 4 }
export const worseStatus = (candidate: Status, baseline: Status) => RANK[candidate] > RANK[baseline]

export interface Observation { status: Status; findings: string[]; ms: number }
/** Renders one source through one pipeline and checks its invariants.
 * `within` enters the pipeline; `positionedOf` returns the route geometry a
 * Flowchart or State layout placed in that pipeline (undefined when none). */
export interface Pipeline {
  name: string
  within: <T>(run: () => T) => Promise<T>
  render: (source: string, options: RenderOptions) => { svg: string; receipt: object }
  layout: (source: string, options: RenderOptions) => { layout: unknown; positioned?: unknown }
}

export interface Rubrics {
  familyHard: (layout: unknown) => string[]
  routeHard?: (source: string, positioned: unknown) => string[]
}

const message = (error: unknown) => { const e = error as { name?: string; message?: string }; return `${e?.name ?? 'Error'}: ${String(e?.message ?? error).split('\n')[0]!.slice(0, 200)}` }

export async function observe(pipeline: Pipeline, rubrics: Rubrics, source: G1aSource, options: RenderOptions = {}): Promise<Observation> {
  const started = performance.now(), findings: string[] = []
  let status: Status = 'error'
  try {
    const { svg, receipt } = await pipeline.within(() => pipeline.render(source.source, options))
    status = ((receipt as { layoutCertification?: { status?: Status } }).layoutCertification?.status) ?? 'none'
    if (source.expected) for (const f of contentFindings(source.expected, svg)) findings.push(`content: ${f}`)
  } catch (error) { findings.push(`render error: ${message(error)}`) }
  try {
    const { layout, positioned } = await pipeline.within(() => pipeline.layout(source.source, options))
    for (const v of rubrics.familyHard(layout)) findings.push(`family rubric: ${v}`)
    if (rubrics.routeHard && positioned !== undefined) for (const v of rubrics.routeHard(source.source, positioned)) findings.push(`route rubric: ${v}`)
  } catch (error) { findings.push(`layout error: ${message(error)}`) }
  return { status, findings, ms: performance.now() - started }
}

export interface Allowed { id: string; pipeline: string; reason: string }
export function loadAllowList(): Allowed[] {
  const entries = JSON.parse(readFileSync(join(import.meta.dir, 'g1a-allow.json'), 'utf8')) as Allowed[]
  for (const entry of entries) if (!entry.id || !entry.pipeline || !entry.reason?.trim()) throw new Error(`g1a-allow.json: every entry needs id, pipeline and reason: ${JSON.stringify(entry)}`)
  return entries
}
