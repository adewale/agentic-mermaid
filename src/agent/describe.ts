import { projectZenUMLSequence, type ZenUMLMessageContext, type ZenUMLNoteContext } from '../zenuml/sequence.ts'
import type { Actor } from '../sequence/types.ts'
import { eventLanes, eventRelations } from '../eventmodeling/parser.ts'
import { isStableFamilyBody, stableFamilyCount, stableFamilyTree } from './stable-family-source-hooks.ts'

// ============================================================================
// describeMermaid — natural-language summary of a diagram.
//
// Loop 9 M12. Returns a one- or two-sentence prose summary per family covering
// entities, edges, and notable structure. Intended for screen-reader output,
// doc generation, and LLM context compaction without re-parsing.
//
// Library: describeMermaid(d, opts?) — accepts a ValidDiagram. Convenience
// describeMermaidSource(source) wraps parseRegisteredMermaid for callers (CLI/MCP) that
// only have a string.
// ============================================================================

import { effectiveC4Shape } from '../c4/config.ts'
import { c4BoundaryText, c4ElementText, c4RelationshipText } from '../c4/projection.ts'
import type { C4Boundary, C4Element, C4Relationship, C4Shape } from '../c4/types.ts'
import { parseGanttModel } from '../gantt/parser.ts'
import { formatGanttInstant, resolveGanttSchedule } from '../gantt/schedule.ts'
import { toMermaidLines } from '../mermaid-source.ts'
import { journeyActorKey } from '../journey/parse-core.ts'
import { displayText } from '../multiline-utils.ts'
import { resolveLabelContent } from '../shared/display-text.ts'
import { arrowheadDirection, directionArrow, type ArrowheadDirection } from '../shared/relation-direction.ts'
import { classRelationMarkers } from './class-body.ts'
import { describeMermaidFacts } from './facts.ts'
import { shownGraphLabel } from './graph-labels.ts'
import { gitGraphCommitLabel } from '../gitgraph/types.ts'
import { usecaseDisplayText } from '../usecase/graph.ts'
import { erEntityDisplayText } from '../er/parser.ts'
import { extractLabelsGeneric, getFamily } from './families.ts'
import { parseRegisteredMermaid } from './parse.ts'
import { sequenceBranchItems, sequenceMessageContexts, sequenceMessages } from './sequence-body.ts'
import { sequenceDisplayText } from '../sequence/text.ts'
import type { ClassValidDiagram, ErValidDiagram, FamilyId, FlowchartValidDiagram, ParsedDiagram, SequenceCreateStatement, SequenceDestroyStatement, SequenceFragment, SequenceFragmentStep, SequenceNoteStatement, SequenceParticipant, SequenceValidDiagram, TimelineValidDiagram, ValidDiagram } from './types.ts'

/** Every describe format, for the CLI flag, the MCP tool schema, and argument checks. */
export const DESCRIBE_FORMATS = ['text', 'json', 'facts'] as const
export type DescribeFormat = (typeof DESCRIBE_FORMATS)[number]

export function isDescribeFormat(value: unknown): value is DescribeFormat {
  return (DESCRIBE_FORMATS as readonly unknown[]).includes(value)
}

export interface DescribeOptions {
  /** 'text' (default): prose summary. 'json': structured AX tree (#7349). 'facts': deterministic semantic facts. */
  format?: DescribeFormat
}

/** Structured accessibility tree (#7349): the graph as a list of nodes + edges. */
export interface DescribeTree {
  kind: string
  /** Visible document title, when retained by this family's readback. */
  title?: string
  nodes: Array<{
    id: string
    label: string
    parentId?: string
    value?: number
    /** Renderer-owned endpoint, not an authored participant. */
    external?: true
    /** The label is describe's own name for something the author did not
     * name (an unnamed series, a generated commit id or merge message, the
     * external caller); the drawing need not show it. */
    generated?: true
    zenuml?: { kind: 'participant'; type: Actor['type'] } | (Pick<ZenUMLNoteContext, 'sourceId' | 'callAncestors' | 'scopes'> & {
      kind: 'note'
      actorIds: readonly string[]
      position: ZenUMLNoteContext['note']['position']
      afterIndex: number
    })
    c4?: ({ category: 'element'; effectiveShape: C4Shape } & Pick<C4Element, 'kind' | 'external' | 'shape' | 'parentId'>) | ({ category: 'boundary' } & Pick<C4Boundary, 'kind' | 'parentId'>)
  }>
  edges: Array<{
    from: string
    to: string
    label?: string
    /** The label is the relationship's kind (`inheritance`, `association`,
     * `after`, `merge`), not text the author wrote or the drawing shows. */
    generated?: true
    /** How the drawn arrowheads read between `from` and `to`; absent means
     * forward (`from` points at `to`). */
    direction?: Exclude<ArrowheadDirection, 'forward'>
    /** A fragment message's branch, and `index`, its position in that branch
     * as the fragment-message ops take it (with `fragmentPath` for a nested
     * fragment). Top-level messages have none; their edges are listed in
     * top-level message index order. */
    sequence?: { fragmentPath?: SequenceFragmentStep[]; fragmentIndex: number; branchIndex: number; index: number; fragmentKind: string; branchLabel?: string }
    zenuml?: Pick<ZenUMLMessageContext, 'kind' | 'sourceId' | 'callAncestors' | 'scopes'> & { id: string }
    c4?: Pick<C4Relationship, 'id' | 'order' | 'index' | 'macro' | 'direction' | 'bidirectional' | 'reversed'> & {
      authoredFrom: string
      authoredTo: string
    }
  }>
  entryPoints: string[]
  sinks: string[]
}

export function describeMermaidSource(source: string, opts: DescribeOptions = {}): string {
  const r = parseRegisteredMermaid(source)
  if (!r.ok) {
    const first = Array.isArray(r.error) ? r.error[0] : undefined
    if (opts.format === 'json') {
      return JSON.stringify({ error: first?.message ?? 'parse error', nodes: [], edges: [] })
    }
    if (opts.format === 'facts') return `error parse ${first?.message ?? 'parse error'}`
    return `Unparseable Mermaid source: ${first?.message ?? 'parse error'}.`
  }
  return describeMermaid(r.value, opts)
}

export function describeMermaid(d: ParsedDiagram, opts: DescribeOptions = {}): string {
  if (opts.format === 'json') return JSON.stringify(describeMermaidTree(d))
  if (opts.format === 'facts') return describeMermaidFacts(d).join('\n')
  if (d.body.kind === 'agentflow') return `An AgentFlow diagram with ${d.body.graph.nodes.size} tasks, ${d.body.graph.edges.length} connections and ${d.body.metadata.size} metadata records.`
  if (d.body.kind === 'usecase') return `A use case diagram with ${d.body.nodes.length} actors and use cases, ${d.body.boundaries.length} boundaries and ${d.body.relationships.length} relationships.`
  if (d.body.kind === 'wardley') return `A Wardley map with ${d.body.nodes.length} components at authored evolution and visibility coordinates and ${d.body.links.length} dependencies.`
  if (d.body.kind === 'venn') return `A Venn diagram with ${d.body.subsets.filter(subset => subset.sets.length === 1).length} sets and ${d.body.subsets.filter(subset => subset.sets.length > 1).length} intersections.`
  if (d.body.kind === 'swimlane') return `A Swimlane diagram with ${d.body.graph.nodes.size} tasks and ${d.body.graph.subgraphs.length} lanes.`
  if (d.body.kind === 'cynefin') return `A Cynefin diagram with ${d.body.domains.reduce((sum, domain) => sum + domain.items.length, 0)} items in five decision domains and ${d.body.transitions.length} transitions.`
  if (d.body.kind === 'railroad') return `A railroad grammar in ${d.body.notation} notation with ${d.body.rules.length} ordered rules.`
  if (d.body.kind === 'treeview') return `A file tree with ${d.body.nodes.length} ordered files and folders.`
  if (d.body.kind === 'flowchart') return describeFlowchart(d as FlowchartValidDiagram)
  if (d.body.kind === 'state') return describeState(d.body)
  if (d.body.kind === 'sequence') return describeSequence(d as SequenceValidDiagram)
  if (d.body.kind === 'timeline') return describeTimeline(d as TimelineValidDiagram)
  if (d.body.kind === 'class') return describeClass(d as ClassValidDiagram)
  if (d.body.kind === 'er') return describeEr(d as ErValidDiagram)
  if (d.body.kind === 'journey') return describeJourney(d.body)
  if (d.body.kind === 'architecture') return describeArchitecture(d.body)
  if (d.body.kind === 'xychart') return describeXyChart(d.body)
  if (d.body.kind === 'gantt') return describeGantt(d as ValidDiagram & { body: import('./types.ts').GanttBody })
  if (d.body.kind === 'pie') return describePie(d.body)
  if (d.body.kind === 'quadrant') return describeQuadrant(d.body)
  if (d.body.kind === 'mindmap') return describeMindmap(d.body)
  if (d.body.kind === 'gitgraph') return describeGitGraph(d.body)
  if (d.body.kind === 'radar') {
    const axes = d.body.axes.map(a => a.label).join(', ')
    const curves = d.body.curves.map(c => c.label).join(', ')
    const title = d.body.title ? `"${d.body.title}" ` : ''
    return `A radar chart ${title}comparing ${counted(d.body.curves.length, 'curve')}${curves ? ` (${curves})` : ''} across ${counted(d.body.axes.length, 'axis', 'axes')}${axes ? ` (${axes})` : ''}.`
  }
  if (d.body.kind === 'c4') return `A ${d.body.variant} architecture diagram${d.body.title ? ` \"${d.body.title}\"` : ''} with ${counted(d.body.elements.length, 'element')}, ${counted(d.body.boundaries.length, 'boundary', 'boundaries')} and ${counted(d.body.relationships.length, 'interaction')}.`
  if (d.body.kind === 'sankey') {
    const nodes = new Set<string>()
    for (const link of d.body.links) {
      nodes.add(link.source)
      nodes.add(link.target)
    }
    const total = d.body.links.reduce((sum, link) => sum + link.value, 0)
    return `A sankey diagram flowing ${total} across ${counted(d.body.links.length, 'link')} between ${counted(nodes.size, 'node')}.`
  }
  if (d.body.kind === 'zenuml') {
    const model = projectZenUMLSequence(d.body)
    return `A ZenUML interaction${model.title === undefined ? '' : ` titled ${JSON.stringify(model.title)}`} with ${counted(model.actors.filter(actor => !actor.external).length, 'participant')}, ${counted(model.messages.length, 'message')} and ${counted(model.blocks.length, 'control scope')}.`
  }
  if (d.body.kind === 'eventmodeling') return `An Event Modeling diagram with ${counted(d.body.frames.length, 'frame')} and ${counted(eventRelations(d.body).length, 'relation')}.`
  if (isStableFamilyBody(d.body)) {
    const count = stableFamilyCount(d.body)
    return `A ${d.kind} diagram with ${counted(count.nodes, 'item')}, ${counted(count.groups, 'group')} and ${counted(count.edges, 'relationship')}.`
  }
  if (d.body.kind === 'opaque') return describeOpaque(d.kind, d.body.source)
  if (d.body.kind === 'extension') return describeOpaque(d.kind, d.body.source)
  if (d.body.kind === 'preserved') return `An unregistered ${d.body.preservation.upstreamFamilyId ?? d.body.preservation.header} diagram preserved as source. ${d.body.diagnostic.message}`
  // Exhaustiveness guard: a new family must declare its prose here. This is why
  // pie/quadrant silently fell through to a "not yet supported" line for months.
  const _never: never = d.body
  void _never
  return `A ${d.kind} diagram.`
}

/**
 * #7349: machine-readable accessibility tree — the graph as a flat node/edge
 * list with entry points and sinks. More useful to agents and screen-reader
 * tooling than prose. Covers the structured families; source-level/opaque
 * families expose extracted labels as nodes and no edges.
 */
export function describeMermaidTree(d: ParsedDiagram): DescribeTree {
  const tree: DescribeTree = { kind: d.kind, nodes: [], edges: [], entryPoints: [], sinks: [] }
  if (d.body.kind === 'flowchart' || d.body.kind === 'swimlane' || d.body.kind === 'agentflow') {
    const g = d.body.graph
    const parentOf = flowchartParents(g.subgraphs)
    const visitGroups = (groups: typeof g.subgraphs, parentId?: string): void => {
      for (const group of groups) {
        if (!g.nodes.has(group.id)) tree.nodes.push({ id: group.id, label: group.label ? shownGraphLabel(group.label, group.labelContent) : group.id, ...(parentId ? { parentId } : {}) })
        visitGroups(group.children, group.id)
      }
    }
    visitGroups(g.subgraphs)
    for (const n of g.nodes.values()) {
      const parentId = parentOf.get(n.id)
      tree.nodes.push({ id: n.id, label: n.label ? shownGraphLabel(n.label, n.labelContent) : n.id, ...(parentId ? { parentId } : {}) })
    }
    for (const e of g.edges) tree.edges.push({ from: e.source, to: e.target, label: e.label ? shownGraphLabel(e.label, e.labelContent) : undefined, ...treeDirection(arrowheadDirection(e.hasArrowStart, e.hasArrowEnd)) })
  } else if (d.body.kind === 'usecase') {
    const shown = (label: string | undefined, labelType: string | undefined, fallback: string) => label === undefined ? fallback : usecaseDisplayText(label, labelType)
    tree.nodes.push(...d.body.boundaries.map(node => ({ id: node.id, label: shown(node.label, node.labelType, node.id) })), ...d.body.nodes.map(node => ({ id: node.id, label: shown(node.label, node.labelType, node.id), ...(node.parentId ? { parentId: node.parentId } : {}) })))
    // An include or extend is drawn as its keyword; another relationship
    // without a label is named by its kind.
    tree.edges.push(...d.body.relationships.map(edge => ({ from: edge.source, to: edge.target,
      ...(edge.type === 'include' || edge.type === 'extend' ? { label: `<<${edge.type}>>` } : edge.label === undefined ? { label: edge.type, generated: true as const } : { label: usecaseDisplayText(edge.label, edge.labelType) }) })))
  } else if (d.body.kind === 'wardley') {
    tree.nodes.push(...d.body.nodes.map(node => ({ id: node.id, label: `${node.label} [visibility ${node.y}%, evolution ${node.x}%]` })))
    tree.edges.push(...d.body.links.map(link => ({ from: link.source, to: link.target, ...(link.label ? { label: link.label } : {}) })))
  } else if (d.body.kind === 'venn') {
    tree.nodes.push(...d.body.subsets.map(subset => ({ id: JSON.stringify(subset.sets), label: subset.label ?? subset.sets.join(' ∩ '), value: subset.size })), ...d.body.textNodes.map(node => ({ id: node.id, label: node.label ?? node.id, parentId: JSON.stringify(node.sets) })))
  } else if (d.body.kind === 'cynefin') {
    tree.nodes.push(...d.body.domains.flatMap(domain => [{ id: domain.name, label: domain.name }, ...domain.items.map((item,index) => ({ id: `${domain.name}:${index}`, label: item.label, parentId: domain.name }))]))
    tree.edges.push(...d.body.transitions.map(transition => ({ from: transition.from, to: transition.to, ...(transition.label ? { label: transition.label } : {}) })))
  } else if (d.body.kind === 'railroad') {
    tree.nodes.push(...d.body.rules.map((rule, index) => ({ id: `rule#${index}:${rule.name}`, label: rule.name })))
  } else if (d.body.kind === 'treeview') {
    tree.nodes.push(...d.body.nodes.map(node => ({ id: node.id, label: node.label, ...(node.parentId ? { parentId: node.parentId } : {}) })))
    tree.edges.push(...d.body.nodes.flatMap(node => node.parentId ? [{ from: node.parentId, to: node.id }] : []))
  } else if (d.body.kind === 'state') {
    const visit = (states: import('./types.ts').StateNode[], transitions: import('./types.ts').StateTransition[], parentId?: string) => {
      for (const s of states) {
        tree.nodes.push({ id: s.id, label: s.label || s.id, ...(parentId ? { parentId } : {}) })
        if (s.regions) for (const region of s.regions) visit(region.states, region.transitions, s.id)
        else if (s.states !== undefined) visit(s.states, s.transitions ?? [], s.id)
      }
      for (const t of transitions) tree.edges.push({ from: t.from, to: t.to, label: t.label || undefined })
    }
    visit(d.body.states, d.body.transitions)
    // A state diagram names its entries and exits: the targets of each scope's
    // `[*] -->` and the sources of its `--> [*]`, as the summary lists them.
    const ends = statePseudostateEnds(d.body)
    tree.entryPoints.push(...new Set(ends.initial.map(end => end.id)))
    tree.sinks.push(...new Set(ends.final.map(end => end.id)))
    return tree
  } else if (d.body.kind === 'sequence') {
    for (const p of d.body.participants) tree.nodes.push({ id: p.id, label: sequenceParticipantDisplay(p) })
    sequenceMessageContexts(d.body).forEach(context => {
      const m = context.message
      const branchLabel = context.scope === 'fragment' ? sequenceBranchDisplay(context.fragment, context.branchIndex) : ''
      tree.edges.push({
        from: m.from,
        to: m.to,
        label: (m.text && sequenceDisplayText(m.text, m.textContent)) || undefined,
        ...(context.scope === 'fragment'
          ? {
              sequence: {
                ...(context.fragmentPath ? { fragmentPath: context.fragmentPath } : {}),
                fragmentIndex: context.fragmentIndex,
                branchIndex: context.branchIndex,
                index: context.index,
                fragmentKind: context.fragmentKind,
                ...(branchLabel ? { branchLabel } : {}),
              },
            }
          : {}),
      })
    })
  } else if (d.body.kind === 'class') {
    for (const c of d.body.classes) tree.nodes.push({ id: c.id, label: c.label || c.id })
    for (const r of d.body.relations) tree.edges.push({ from: r.from, to: r.to, label: r.label || r.kind, ...(r.label ? {} : { generated: true as const }), ...treeDirection(classRelationDirection(r)) })
  } else if (d.body.kind === 'er') {
    for (const e of d.body.entities) {
      const drawn = e.label ? { label: e.label, labelContent: e.labelContent } : erEntityDisplayText(e.id, undefined)
      tree.nodes.push({ id: e.id, label: displayText(resolveLabelContent(drawn.label, drawn.labelContent)) })
    }
    for (const r of d.body.relations) tree.edges.push({ from: r.from, to: r.to, label: r.label ? displayText(resolveLabelContent(r.label, r.labelContent)) : undefined })
  } else if (d.body.kind === 'timeline') {
    // Periods before the first `section` belong to no section: the parser's
    // implicit holder has no label and is not drawn as one.
    if (d.body.title !== undefined) tree.title = d.body.title
    for (const s of d.body.sections) {
      if (s.label !== undefined) tree.nodes.push({ id: s.id, label: s.label })
      for (const p of s.periods) tree.nodes.push({ id: p.id, label: p.label, ...(s.label !== undefined ? { parentId: s.id } : {}) })
    }
  } else if (d.body.kind === 'journey') {
    // Tasks carry their journey semantics (score + actors) in the label, the
    // same way pie embeds values and quadrant embeds coordinates — an agent
    // reading the tree can find the pain points without re-parsing source.
    for (const s of d.body.sections)
      for (const t of s.tasks) {
        const actors = t.actors.length ? `; ${t.actors.map((actor, index) => displayText(resolveLabelContent(actor, t.actorContents?.[index]))).join(', ')}` : ''
        tree.nodes.push({ id: t.id, label: `${displayText(resolveLabelContent(t.text, t.textContent))} (score ${t.score}${actors})` })
      }
  } else if (d.body.kind === 'architecture') {
    const parent = (parentId: string | undefined) => (parentId ? { parentId } : {})
    for (const g of d.body.groups) tree.nodes.push({ id: g.id, label: g.label || g.id, ...parent(g.parentId) })
    for (const s of d.body.services) tree.nodes.push({ id: s.id, label: s.label || s.id, ...parent(s.parentId) })
    for (const j of d.body.junctions) tree.nodes.push({ id: j.id, label: j.id, ...parent(j.parentId) })
    for (const e of d.body.edges) tree.edges.push({ from: e.source.id, to: e.target.id, label: e.label || undefined, ...treeDirection(arrowheadDirection(e.hasArrowStart, e.hasArrowEnd)) })
  } else if (d.body.kind === 'xychart') {
    // Series are the nodes of an xychart AX tree; charts have no edges.
    for (const s of d.body.series) tree.nodes.push({ id: s.id, label: s.name || `${s.kind} series`, ...(s.name ? {} : { generated: true as const }) })
  } else if (d.body.kind === 'gantt') {
    // Tasks are the nodes; after/until references are the edges, so the
    // generic entry/sink pass below reports dependency entry tasks and sinks.
    for (const s of d.body.sections)
      for (const t of s.tasks) {
        tree.nodes.push({ id: t.taskId ?? t.id, label: t.label })
      }
    const idOf = new Map<string, string>()
    for (const s of d.body.sections) for (const t of s.tasks) if (t.taskId) idOf.set(t.taskId, t.taskId)
    for (const s of d.body.sections)
      for (const t of s.tasks) {
        for (const [expr, label] of [
          [t.start, 'after'],
          [t.end, 'until'],
        ] as const) {
          const m = expr?.match(/^(?:after|until)\s+(.+)$/)
          if (!m || !expr!.startsWith(label)) continue
          for (const ref of m[1]!.split(/\s+/).filter(Boolean)) {
            if (idOf.has(ref)) tree.edges.push({ from: ref, to: t.taskId ?? t.id, label, generated: true })
          }
        }
      }
  } else if (d.body.kind === 'pie') {
    // Slices are the nodes of a pie AX tree; charts have no edges.
    for (const sl of d.body.slices) tree.nodes.push({ id: sl.id, label: `${sl.label} (${sl.value})` })
  } else if (d.body.kind === 'quadrant') {
    // Plotted points are the nodes; quadrant charts have no edges.
    d.body.points.forEach((p, i) => tree.nodes.push({ id: `point-${i}`, label: `${p.label} [${p.x}, ${p.y}]` }))
  } else if (d.body.kind === 'mindmap') {
    const visit = (node: import('../mindmap/types.ts').MindmapNode, parent?: string): void => {
      tree.nodes.push({ id: node.id, label: displayText(node.label) })
      if (parent) tree.edges.push({ from: parent, to: node.id })
      node.children.forEach(child => visit(child, node.id))
    }
    visit(d.body.root)
  } else if (d.body.kind === 'gitgraph') {
    for (const commit of d.body.commits) {
      // The label the renderer draws; a merge or cherry-pick message and an
      // id the author did not write are the parser's own.
      tree.nodes.push({ id: commit.id, label: gitGraphCommitLabel(commit), ...(!commit.customId && (commit.source !== 'commit' || !commit.message) ? { generated: true as const } : {}) })
      commit.parents.forEach(parent => tree.edges.push({ from: parent, to: commit.id, ...(commit.source === 'commit' ? {} : { label: commit.source, generated: true as const }) }))
    }
  } else if (d.body.kind === 'radar') {
    // Axes and curves are the nodes of a radar AX tree; charts have no edges.
    d.body.axes.forEach((a, i) => tree.nodes.push({ id: `axis-${i}`, label: a.label }))
    d.body.curves.forEach((c, i) => tree.nodes.push({ id: `curve-${i}`, label: c.label }))
  } else if (d.body.kind === 'c4') {
    for (const boundary of d.body.boundaries)
      tree.nodes.push({
        id: boundary.id,
        label: c4BoundaryText(boundary),
        c4: { category: 'boundary', kind: boundary.kind, ...(boundary.parentId === undefined ? {} : { parentId: boundary.parentId }) },
      })
    for (const element of d.body.elements)
      tree.nodes.push({
        id: element.id,
        label: c4ElementText(element),
        c4: { category: 'element', kind: element.kind, external: element.external, shape: element.shape, effectiveShape: effectiveC4Shape(element), ...(element.parentId === undefined ? {} : { parentId: element.parentId }) },
      })
    for (const relationship of d.body.relationships) {
      const { id, order, index, macro, direction, bidirectional, reversed } = relationship
      tree.edges.push({
        from: relationship.source,
        to: relationship.target,
        label: c4RelationshipText(d.body, relationship),
        c4: { id, order, macro, bidirectional, reversed, authoredFrom: relationship.from, authoredTo: relationship.to, ...(index === undefined ? {} : { index }), ...(direction === undefined ? {} : { direction }) },
      })
    }
  } else if (d.body.kind === 'sankey') {
    // Flow nodes are the AX nodes; each CSV row is a directed edge, so the
    // generic entry/sink pass below reports sources and terminal sinks.
    const seen = new Set<string>()
    for (const link of d.body.links) {
      for (const label of [link.source, link.target]) {
        if (seen.has(label)) continue
        seen.add(label)
        tree.nodes.push({ id: label, label })
      }
      tree.edges.push({ from: link.source, to: link.target, label: String(link.value) })
    }
  } else if (d.body.kind === 'zenuml') {
    const notes: DescribeTree['nodes'] = []
    const model = projectZenUMLSequence(d.body, {
      message: ({ message, kind, sourceId, callAncestors, scopes }) => {
        tree.edges.push({ from: message.from, to: message.to, label: message.label, zenuml: { id: message.id!, kind, sourceId, callAncestors, scopes } })
      },
      note: ({ note, sourceId, callAncestors, scopes }) => {
        notes.push({ id: note.id!, label: displayText(resolveLabelContent(note.text, note.textContent)), ...(note.parentId ? { parentId: note.parentId } : {}), zenuml: { kind: 'note', sourceId, actorIds: note.actorIds, position: note.position, afterIndex: note.afterIndex, callAncestors, scopes } })
      },
    })
    if (model.title !== undefined) tree.title = model.title
    tree.nodes.push(...model.actors.map(actor => ({ id: actor.id, label: actor.external ? 'External caller' : actor.label, ...(actor.external ? { external: true as const, generated: true as const } : { zenuml: { kind: 'participant' as const, type: actor.type } }) })), ...notes)
  } else if (d.body.kind === 'eventmodeling') {
    const lanes = eventLanes(d.body)
    tree.nodes.push(...lanes.map(lane => ({ id: lane.id, label: lane.label })))
    tree.nodes.push(...d.body.frames.map(frame => ({ id: frame.id, label: frame.entity, parentId: lanes.find(lane => lane.members.includes(frame.id))!.id })))
    tree.edges.push(...eventRelations(d.body))
  } else if (isStableFamilyBody(d.body)) {
    const semantics = stableFamilyTree(d.body)
    tree.nodes.push(...semantics.nodes)
    tree.edges.push(...semantics.edges)
  } else if (d.body.kind === 'opaque') {
    const plugin = getFamily(d.kind)
    const labels = (plugin?.extractLabels ?? extractLabelsGeneric)(d.body.source)
    labels.forEach((label, index) => tree.nodes.push({ id: label.target || `label-${index}`, label: label.text }))
  } else if (d.body.kind === 'extension') {
    const plugin = getFamily(d.kind)
    const labels = (plugin?.extractLabels ?? extractLabelsGeneric)(d.body.source)
    labels.forEach((label, index) => tree.nodes.push({ id: label.target || `label-${index}`, label: label.text }))
  } else if (d.body.kind === 'preserved') {
    // Preserved sources have no registered semantic contract to project.
  } else {
    // Exhaustiveness guard: a new structured family must add a node/edge branch
    // above rather than silently producing an empty accessibility tree.
    const _never: never = d.body
    void _never
  }
  // Entry points (no incoming) and sinks (no outgoing), read in the order the
  // arrowheads point: a reverse edge flows into `from`, and an edge with both
  // or no arrowheads leaves and enters each endpoint.
  const incoming = new Set<string>()
  const outgoing = new Set<string>()
  for (const edge of tree.edges) {
    const [tail, head] = edge.direction === 'reverse' ? [edge.to, edge.from] : [edge.from, edge.to]
    outgoing.add(tail)
    incoming.add(head)
    if (edge.c4?.bidirectional || edge.direction === 'bidirectional' || edge.direction === 'undirected') {
      outgoing.add(head)
      incoming.add(tail)
    }
  }
  for (const n of tree.nodes) {
    if (!incoming.has(n.id) && outgoing.has(n.id)) tree.entryPoints.push(n.id)
    if (!outgoing.has(n.id) && incoming.has(n.id)) tree.sinks.push(n.id)
  }
  return tree
}

function describeMindmap(body: import('./types.ts').MindmapBody): string {
  let count = 0
  let leaves = 0
  const top = body.root.children.map(node => displayText(node.label))
  const visit = (node: import('../mindmap/types.ts').MindmapNode): void => {
    count++
    if (node.children.length === 0) leaves++
    node.children.forEach(visit)
  }
  visit(body.root)
  return `A ${count}-node mindmap rooted at ${displayText(body.root.label)}, with ${counted(leaves, 'leaf', 'leaves')}.${top.length ? ` Main branches: ${top.join(', ')}.` : ''}`
}

function describeGitGraph(body: import('./types.ts').GitGraphBody): string {
  const merges = body.commits.filter(commit => commit.source === 'merge').length
  const cherries = body.commits.filter(commit => commit.source === 'cherry-pick').length
  return `A GitGraph with ${counted(body.commits.length, 'commit')} across ${counted(body.branches.length, 'branch', 'branches')}, including ${counted(merges, 'merge')} and ${counted(cherries, 'cherry-pick')}. Branches: ${body.branches.map(branch => branch.name).join(', ')}.`
}

function describeFlowchart(d: FlowchartValidDiagram): string {
  const g = d.body.graph
  const nodes = Array.from(g.nodes.values())
  const edges = g.edges
  const labels = nodes.map(n => n.label ? shownGraphLabel(n.label, n.labelContent) : n.id)
  const tree = describeMermaidTree(d)
  const edgeStr = edges.map(e => {
    const lbl = e.label ? ` (${shownGraphLabel(e.label, e.labelContent)})` : ''
    return `${e.source} ${directionArrow(arrowheadDirection(e.hasArrowStart, e.hasArrowEnd))} ${e.target}${lbl}`
  })
  const subgraphs: string[] = []
  const visitGroups = (groups: typeof g.subgraphs): void => {
    for (const group of groups) {
      subgraphs.push(memberList(group.label ? shownGraphLabel(group.label, group.labelContent) : group.id, [...group.children.map(child => child.id), ...group.nodeIds]))
      visitGroups(group.children)
    }
  }
  visitGroups(g.subgraphs)
  let s = `A ${nodes.length}-node flowchart with ${counted(edges.length, 'edge')}. Nodes: ${labels.join(', ')}.`
  if (subgraphs.length > 0) s += ` Subgraphs: ${subgraphs.join('; ')}.`
  if (edgeStr.length > 0) s += ` Edges: ${edgeStr.join('; ')}.`
  if (tree.entryPoints.length > 0) s += ` Entry points: ${tree.entryPoints.join(', ')}.`
  if (tree.sinks.length > 0) s += ` Sinks: ${tree.sinks.join(', ')}.`
  return s
}

/** A count with its noun in number agreement: `1 edge`, `2 edges`. Every
 * summary sentence counts through here. */
function counted(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`
}

/** A group named with the ids it directly contains, as describe prose lists it. */
function memberList(name: string, members: readonly string[]): string {
  return `${name} [${members.length > 0 ? members.join(', ') : 'empty'}]`
}

/** The tree field for a non-forward direction; forward edges stay unmarked. */
function treeDirection(direction: ArrowheadDirection): { direction?: Exclude<ArrowheadDirection, 'forward'> } {
  return direction === 'forward' ? {} : { direction }
}

/** A class relation reads toward the ends that carry its markers. */
function classRelationDirection(relation: import('./types.ts').ClassRelation): ArrowheadDirection {
  const { at } = classRelationMarkers(relation)
  return arrowheadDirection(at === 'from' || at === 'both', at === 'to' || at === 'both')
}

/** Each flowchart node's innermost subgraph. */
function flowchartParents(groups: FlowchartValidDiagram['body']['graph']['subgraphs']): Map<string, string> {
  const parents = new Map<string, string>()
  const visit = (items: typeof groups): void => {
    for (const group of items) {
      for (const id of group.nodeIds) parents.set(id, group.id)
      visit(group.children)
    }
  }
  visit(groups)
  return parents
}

function describeState(body: import('./types.ts').StateBody): string {
  const flat: import('./types.ts').StateNode[] = []
  const allTransitions: import('./types.ts').StateTransition[] = []
  const collect = (states: import('./types.ts').StateNode[], transitions: import('./types.ts').StateTransition[]) => {
    for (const s of states) {
      flat.push(s)
      if (s.regions) for (const region of s.regions) collect(region.states, region.transitions)
      else if (s.states !== undefined) collect(s.states, s.transitions ?? [])
    }
    allTransitions.push(...transitions)
  }
  collect(body.states, body.transitions)
  const composites = flat.filter(s => s.states !== undefined || s.regions !== undefined)
  const stateLabels = flat.map(s => s.label || s.id)
  const transStr = allTransitions.map(t => {
    const lbl = t.label ? ` (${t.label})` : ''
    return `${t.from} -> ${t.to}${lbl}`
  })
  const ends = statePseudostateEnds(body)
  let s = `A state diagram with ${counted(flat.length, 'state')} and ${counted(allTransitions.length, 'transition')}.`
  if (composites.length > 0) s += ` Composite states: ${composites.map(c => c.label || c.id).join(', ')}.`
  if (stateLabels.length > 0) s += ` States: ${stateLabels.join(', ')}.`
  const stereotypes = flat.filter(state => state.stereotype).map(state => `${state.label || state.id} (${state.stereotype})`)
  if (stereotypes.length > 0) s += ` Pseudostates: ${stereotypes.join(', ')}.`
  if ((body.notes ?? []).length > 0) {
    s += ` Notes: ${body.notes!.map(note => `${note.side} of ${note.target}: ${note.text}`).join('; ')}.`
  }
  if (body.floatingNotes?.length) s += ` Floating notes: ${body.floatingNotes.map(note => `${note.id}${note.scope ? ` in ${note.scope.parent}${note.scope.region !== undefined ? ` region ${note.scope.region}` : ''}` : ''}: ${note.text}`).join('; ')}.`
  if (transStr.length > 0) s += ` Transitions: ${transStr.join('; ')}.`
  if (ends.initial.length > 0) s += ` Initial: ${ends.initial.map(stateEndText).join(', ')}.`
  if (ends.final.length > 0) s += ` Final: ${ends.final.map(stateEndText).join(', ')}.`
  return s
}

interface StatePseudostateEnd { id: string; scope?: string }

/** Each scope's `[*]` reads as that scope's start (as a source) or end (as a
 * target): the states it enters and the states that leave through it, with
 * the composite (and region) that owns the transition. */
function statePseudostateEnds(body: import('./types.ts').StateBody): { initial: StatePseudostateEnd[]; final: StatePseudostateEnd[] } {
  const initial: StatePseudostateEnd[] = []
  const final: StatePseudostateEnd[] = []
  const visit = (states: import('./types.ts').StateNode[], transitions: import('./types.ts').StateTransition[], scope?: string) => {
    for (const t of transitions) {
      if (t.from === '[*]' && t.to !== '[*]') initial.push({ id: t.to, ...(scope ? { scope } : {}) })
      if (t.to === '[*]' && t.from !== '[*]') final.push({ id: t.from, ...(scope ? { scope } : {}) })
    }
    for (const s of states) {
      if (s.regions) s.regions.forEach((region, index) => visit(region.states, region.transitions, `${s.id} region ${index}`))
      else if (s.states !== undefined) visit(s.states, s.transitions ?? [], s.id)
    }
  }
  visit(body.states, body.transitions)
  return { initial, final }
}

function stateEndText(end: StatePseudostateEnd): string {
  return end.scope ? `${end.id} (in ${end.scope})` : end.id
}

function describeSequence(d: SequenceValidDiagram): string {
  const parts = d.body.participants
  const partStr = parts.map(sequenceParticipantDisplay).join(', ')
  let s = `A sequence diagram between ${partStr || '(no participants)'}.`
  const interactions: string[] = []
  let fragmentIndex = 0
  for (const statement of d.body.statements) {
    if (statement.kind === 'message') {
      const message = d.body.messages[statement.ref]
      if (message) interactions.push(`message ${message.from} -> ${message.to}: ${sequenceDisplayText(message.text, message.textContent)}`)
      continue
    }
    if (statement.kind === 'create' || statement.kind === 'destroy') {
      interactions.push(sequenceLifecycleDisplay(statement))
      continue
    }
    if (statement.kind === 'note') {
      interactions.push(sequenceNoteDisplay(statement))
      continue
    }
    if (statement.kind !== 'fragment') continue
    interactions.push(sequenceFragmentDisplay(statement.fragment, String(fragmentIndex)))
    fragmentIndex++
  }
  if (interactions.length > 0) s += ` Interactions in source order: ${interactions.join('; ')}.`
  return s
}

/** A fragment and its branches in source order; a nested fragment is named
 * by its facts path (`0.1.0`) and its branches are braced. */
function sequenceFragmentDisplay(fragment: SequenceFragment, name: string): string {
  const branches = fragment.branches.map((branch, branchIndex) => {
    const label = sequenceBranchDisplay(fragment, branchIndex)
    let nested = 0
    // Preserved lines are left out, as top-level ones are.
    const items = sequenceBranchItems(branch).flatMap(item => !('kind' in item) ? [`${item.from} -> ${item.to}: ${sequenceDisplayText(item.text, item.textContent)}`]
      : item.kind === 'note' ? [sequenceNoteDisplay(item)]
        : item.kind === 'fragment' ? [`{ ${sequenceFragmentDisplay(item.fragment, `${name}.${branchIndex}.${nested++}`)} }`]
          : item.kind === 'opaque-block' || item.kind === 'activation' ? [] : [sequenceLifecycleDisplay(item)]).join('; ') || 'no messages'
    return `branch ${branchIndex}${label ? ` (${label})` : ''}: ${items}`
  })
  return `fragment ${name} (${fragment.fragmentKind}): ${branches.join(' | ')}`
}

function sequenceNoteDisplay(note: SequenceNoteStatement): string {
  return `note ${note.position === 'over' ? 'over' : `${note.position} of`} ${note.actorIds.join(',')}: ${sequenceDisplayText(note.text, note.textContent)}`
}

function sequenceLifecycleDisplay(statement: SequenceCreateStatement | SequenceDestroyStatement): string {
  if (statement.kind === 'destroy') return `destroy ${statement.actorId}`
  return `create ${statement.type ?? statement.declaration} ${statement.id}${statement.label !== statement.id ? ` (${sequenceDisplayText(statement.label, statement.labelContent)})` : ''}`
}

/** A participant's name as drawn; the body keeps authored quotes and markup. */
function sequenceParticipantDisplay(p: SequenceParticipant): string {
  return p.label ? sequenceDisplayText(p.label, p.labelContent) : p.id
}

/** A branch's caption as drawn; the first branch shows the fragment's. */
function sequenceBranchDisplay(fragment: SequenceFragment, branchIndex: number): string {
  const branch = fragment.branches[branchIndex]
  if (branch?.label !== undefined) return sequenceDisplayText(branch.label, branch.labelContent)
  return branchIndex === 0 && fragment.label !== undefined ? sequenceDisplayText(fragment.label, fragment.labelContent) : ''
}

function describeTimeline(d: TimelineValidDiagram): string {
  const { title, sections } = d.body
  const sectioned = sections.filter(section => section.label !== undefined)
  const unsectioned = sections.filter(section => section.label === undefined).flatMap(section => section.periods.map(period => period.label))
  const periods = sections.reduce((n, section) => n + section.periods.length, 0)
  let s = `A timeline${title !== undefined ? ` titled "${title}"` : ''} with ${counted(sectioned.length, 'section')} and ${counted(periods, 'period')}.`
  if (unsectioned.length > 0) s += ` Unsectioned periods: ${unsectioned.join(', ')}.`
  if (sectioned.length > 0) s += ` Sections: ${sectioned.map(section => memberList(section.label!, section.periods.map(period => period.label))).join('; ')}.`
  return s
}

function describeJourney(body: import('./types.ts').JourneyBody): string {
  const sections = body.sections
  const taskCount = sections.reduce((n, s) => n + s.tasks.length, 0)
  const actors = new Map(sections.flatMap(s => s.tasks.flatMap(t => t.actors.map((actor, index) => [journeyActorKey(actor, t.actorContents?.[index]), displayText(resolveLabelContent(actor, t.actorContents?.[index]))] as const))))
  let s = `A user journey${body.title ? ` titled "${displayText(resolveLabelContent(body.title, body.titleContent))}"` : ''} with ${counted(sections.length, 'section')} and ${counted(taskCount, 'task')}.`
  const sectionLabels = sections.flatMap(sec => sec.label === undefined ? [] : [displayText(resolveLabelContent(sec.label, sec.labelContent))])
  if (sectionLabels.length > 0) s += ` Sections: ${sectionLabels.join(', ')}.`
  const taskStr = sections.flatMap(sec => sec.tasks.map(t => `${displayText(resolveLabelContent(t.text, t.textContent))} (${t.score})`))
  if (taskStr.length > 0) s += ` Tasks: ${taskStr.join(', ')}.`
  if (actors.size > 0) s += ` Actors: ${[...actors.values()].join(', ')}.`
  return s
}

function describeArchitecture(body: import('./types.ts').ArchitectureBody): string {
  const groups = body.groups
  const services = body.services
  const junctions = body.junctions
  const edges = body.edges
  let s = `An architecture diagram${body.title ? ` titled "${body.title}"` : ''} with ${counted(groups.length, 'group')}, ${counted(services.length, 'service')}, and ${counted(edges.length, 'connection')}.`
  if (body.accessibilityTitle) s += ` Accessible title: ${body.accessibilityTitle}.`
  if (body.accessibilityDescription) s += ` Accessible description: ${body.accessibilityDescription.replace(/\n/g, ' ')}.`
  if (groups.length > 0) {
    const members = (id: string) => [...groups, ...services, ...junctions].filter(item => item.parentId === id).map(item => item.id)
    s += ` Groups: ${groups.map(g => memberList(g.label || g.id, members(g.id))).join('; ')}.`
  }
  if (services.length > 0) s += ` Services: ${services.map(sv => sv.label || sv.id).join(', ')}.`
  if (junctions.length > 0) s += ` Junctions: ${junctions.map(j => j.id).join(', ')}.`
  const edgeStr = edges.map(e => `${e.source.id} ${directionArrow(arrowheadDirection(e.hasArrowStart, e.hasArrowEnd))} ${e.target.id}${e.label ? ` (${e.label})` : ''}`)
  if (edgeStr.length > 0) s += ` Connections: ${edgeStr.join('; ')}.`
  return s
}

function describeXyChart(body: import('./types.ts').XyChartBody): string {
  const series = body.series
  const orientation = body.horizontal ? 'horizontal ' : ''
  let s = `An ${orientation}XY chart${body.title ? ` titled "${body.title}"` : ''} with ${counted(series.length, 'series', 'series')}.`
  const axisDesc = (label: string, axis: import('./types.ts').XyChartAxis | undefined): string | undefined => {
    if (!axis) return undefined
    const parts: string[] = []
    if (axis.name !== undefined) parts.push(`"${axis.name}"`)
    if (axis.categories) parts.push(`categories ${axis.categories.join(', ')}`)
    if (axis.range) parts.push(`range ${axis.range.min}–${axis.range.max}`)
    return parts.length > 0 ? `${label}: ${parts.join(', ')}` : undefined
  }
  const axes = [axisDesc('x-axis', body.xAxis), axisDesc('y-axis', body.yAxis)].filter((a): a is string => a !== undefined)
  if (axes.length > 0) s += ` Axes — ${axes.join('; ')}.`
  const seriesStr = series.map(se => `${se.kind}${se.name ? ` ${se.name}` : ''} [${se.values.join(', ')}]`)
  if (seriesStr.length > 0) s += ` Series: ${seriesStr.join('; ')}.`
  return s
}

function describePie(body: import('./types.ts').PieBody): string {
  let s = `A pie chart${body.title ? ` titled "${body.title}"` : ''} with ${counted(body.slices.length, 'slice')}.`
  const sliceStr = body.slices.map(sl => `${sl.label} (${sl.value})`)
  if (sliceStr.length > 0) s += ` Slices: ${sliceStr.join(', ')}.`
  return s
}

function describeQuadrant(body: import('./types.ts').QuadrantBody): string {
  let s = `A quadrant chart${body.title ? ` titled "${body.title}"` : ''} with ${counted(body.points.length, 'point')}.`
  const regions = body.quadrants.filter((q): q is string => Boolean(q))
  if (regions.length > 0) s += ` Quadrants: ${regions.join(', ')}.`
  const pointStr = body.points.map(p => `${p.label} [${p.x}, ${p.y}]`)
  if (pointStr.length > 0) s += ` Points: ${pointStr.join(', ')}.`
  return s
}

function describeClass(d: ClassValidDiagram): string {
  const classes = d.body.classes.filter(node => !node.isInterface)
  const interfaces = d.body.classes.filter(node => node.isInterface)
  const relations = d.body.relations
  const names = classes.map(c => (c.generic ? `${c.id}<${c.generic}>` : c.id))
  const relStr = relations.map(r => `${r.from} ${directionArrow(classRelationDirection(r))} ${r.to} (${r.kind})`)
  let s = `A class diagram with ${counted(classes.length, 'class', 'classes')}.`
  if (names.length > 0) s += ` Classes: ${names.join(', ')}.`
  if (interfaces.length > 0) s += ` Interfaces: ${interfaces.map(node => node.label ?? node.id).join(', ')}.`
  // Namespace membership (repo #118): name each namespace with its members.
  const namespaces = d.body.namespaces ?? []
  if (namespaces.length > 0) {
    const nsStr = namespaces.map(ns => {
      const members = classes.filter(c => c.namespace === ns.name).map(c => c.id)
      return `${ns.name} [${members.join(', ')}]`
    })
    s += ` Namespaces: ${nsStr.join('; ')}.`
  }
  if (relStr.length > 0) s += ` Relations: ${relStr.join('; ')}.`
  return s
}

function describeEr(d: ErValidDiagram): string {
  const entities = d.body.entities
  const relations = d.body.relations
  const names = entities.map(e => (e.label ? `${e.id} ("${e.label}")` : e.id))
  const relStr = relations.map(r => {
    const lbl = r.label ? ` (${r.label})` : ''
    return `${r.from} ${r.leftCard}-${r.rightCard} ${r.to}${lbl}`
  })
  let s = `An ER diagram with ${counted(entities.length, 'entity', 'entities')}.`
  if (names.length > 0) s += ` Entities: ${names.join(', ')}.`
  if (relStr.length > 0) s += ` Relations: ${relStr.join('; ')}.`
  return s
}

function describeGantt(d: ValidDiagram & { body: import('./types.ts').GanttBody }): string {
  const body = d.body
  const tasks = body.sections.flatMap(s => s.tasks)
  let s = `A Gantt chart${body.title ? ` titled "${body.title}"` : ''} with ${counted(body.sections.filter(sec => sec.label !== undefined).length, 'section')} and ${counted(tasks.length, 'task')}.`

  // Resolve the schedule for date range / critical path; raw expressions are
  // the fallback when the source needs context this body cannot see.
  try {
    const schedule = resolveGanttSchedule(parseGanttModel(toMermaidLines(d.canonicalSource)))
    if (schedule.tasks.length > 0) {
      const fmt = schedule.dateOnly ? '%Y-%m-%d' : '%Y-%m-%d %H:%M'
      s += ` Schedule: ${formatGanttInstant(schedule.timeMin, fmt)} to ${formatGanttInstant(schedule.timeMax, fmt)}.`
    } else s += ' No tasks scheduled.'
    if (schedule.analysis && schedule.analysis.criticalPathTaskIds.length > 0) {
      s += ` Critical path: ${schedule.analysis.criticalPathTaskIds.join(' -> ')}.`
    }
  } catch {
    /* unresolvable schedule: keep the structural summary */
  }

  const sectionLabels = body.sections.map(sec => sec.label).filter((l): l is string => l !== undefined)
  if (sectionLabels.length > 0) s += ` Sections: ${sectionLabels.join(', ')}.`
  const taskStr = tasks.map(t => {
    const bits: string[] = []
    const status = t.tags.find(tag => tag === 'done' || tag === 'active' || tag === 'crit')
    if (status) bits.push(status)
    if (t.tags.includes('milestone')) bits.push('milestone')
    if (t.tags.includes('vert')) bits.push('vert marker')
    if (t.start) bits.push(t.start)
    bits.push(t.end)
    return `${t.label} (${bits.join(', ')})`
  })
  if (taskStr.length > 0) s += ` Tasks: ${taskStr.join('; ')}.`
  return s
}

function describeOpaque(kind: FamilyId, source: string): string {
  const plugin = getFamily(kind)
  const labels = (plugin?.extractLabels ?? extractLabelsGeneric)(source).map(label => label.text)
  const unique = Array.from(new Set(labels)).filter(Boolean)
  const family = kind === 'xychart' ? 'XY chart' : kind
  let s = `A ${family} diagram with a source-level body (structured editing not exposed).`
  if (unique.length > 0) s += ` Labels: ${unique.join(', ')}.`
  return s
}
