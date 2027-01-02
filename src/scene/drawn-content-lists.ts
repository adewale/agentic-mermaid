// The content list of each built-in family's layout (drawn-content.ts): the
// items, relations and texts its model says the painter draws, keyed by the
// ids the SVG publishes. Texts are the model's own measured blocks where it
// keeps them, else its labels, so a painter that drops, repeats or swaps
// one is found. One producer per family; Flowchart, State, Swimlane and
// Agentflow take theirs from their rows (basalt/graph/route-content.ts).
import type { FamilyPositionedView } from '../agent/family-registry.ts'
import { classBoxId, classNoteId, classPartIds, classRelationshipKeys } from '../basalt/families/class/part-ids.ts'
import { erEntityRectId, erPartIds, erRelationshipKeys } from '../basalt/families/er/part-ids.ts'
import type { PreparedDisplayText } from '../shared/display-text-reading.ts'
import { type LabelContent, resolveLabelContent } from '../shared/display-text.ts'
import { gitBranchIds, gitCommitShapeId } from '../gitgraph/branch-ids.ts'
import { requirementFrameId, requirementPartIds } from '../requirement/part-ids.ts'
import { wardleyMarkId } from '../wardley/identity.ts'
import { architectureServiceOutlineId } from '../basalt/families/architecture/shared.ts'
import { messageSceneIds, noteSceneIds } from '../sequence/note-ids.ts'
import { radarCurveDrawn } from '../radar/types.ts'
import { type PixelTextBlock, pixelTextLine } from '../shared/prepared-text.ts'
import type { DrawnContentItem, DrawnContentList, DrawnContentRelation, DrawnText } from './drawn-content.ts'

type View = Pick<FamilyPositionedView, 'nodes' | 'edges' | 'groups'>
type Block = Readonly<{ prepared: PreparedDisplayText }>
/** The texts of the measured blocks that are present. */
const blocks = (...values: readonly (Block | undefined | null)[]): DrawnText[] => values.flatMap(block => block ? [block.prepared] : [])
const none = { start: false, end: false } as const
type Group = Readonly<{ id: string; label?: string; labelContent?: LabelContent; labelBlock?: Block }>
/** A group's title: the block its model measured, else its label as the
 * label parser reads it. */
const groupTexts = (group: Group): DrawnText[] => group.labelBlock ? blocks(group.labelBlock) : group.label ? [resolveLabelContent(group.label, group.labelContent)] : []

/** The list of each family whose model keys its drawn parts. A family not
 * here is listed from its projection (`projectedList`). */
const FAMILY_LISTS: Readonly<Record<string, (positioned: never, view: View) => DrawnContentList>> = {
  class: (model: Readonly<{
    classes: readonly Readonly<{ id: string; isInterface?: boolean; labelBlock: Block; annotationBlock?: Block; attributeBlocks: readonly Block[]; methodBlocks: readonly Block[] }>[]
    relationships: readonly Readonly<{ from: string; to: string; markerAt: 'from' | 'to' | 'both' | 'none'; labelBlock?: Block; fromCardinalityBlock?: Block; toCardinalityBlock?: Block }>[]
    namespaces: readonly Group[]
    notes: readonly Readonly<{ for?: string; textBlock?: Block }>[]
  }>, view) => {
    const part = classPartIds(model.classes.map(cls => cls.id), model.namespaces.map(ns => ns.id)), keys = classRelationshipKeys(model.relationships)
    const notes = model.notes.map((note, at) => ({ id: classNoteId(part, at), note }))
    return {
      items: [
        // An interface drawn as a lollipop is its name alone.
        ...model.classes.map(cls => ({ id: cls.id, texts: blocks(cls.annotationBlock, cls.labelBlock, ...cls.attributeBlocks, ...cls.methodBlocks), outline: cls.isInterface ? false as const : classBoxId(part, cls.id) })),
        ...model.namespaces.map(ns => ({ id: ns.id, texts: groupTexts(ns) })),
        ...notes.map(({ id, note }) => ({ id, texts: blocks(note.textBlock) })),
      ],
      relations: [
        ...model.relationships.map((rel, at) => ({
          id: part(`rel:${keys[at]}`), from: rel.from, to: rel.to, start: rel.markerAt === 'from' || rel.markerAt === 'both', end: rel.markerAt === 'to' || rel.markerAt === 'both',
          texts: blocks(rel.labelBlock, rel.fromCardinalityBlock, rel.toCardinalityBlock),
        })),
        // A note for a class is joined to it by a leader.
        ...notes.flatMap(({ id, note }) => note.for ? [{ from: note.for, to: id, ...none, texts: [] }] : []),
      ],
    }
  },
  er: (model: Readonly<{
    entities: readonly Readonly<{ id: string; attributes: readonly unknown[]; labelBlock: Block; emptyAttributeBlock?: Block; attributeBlocks: readonly Readonly<{ type: Block; name: Block; keys?: Block; comment?: Block }>[] }>[]
    relationships: readonly Readonly<{ entity1: string; entity2: string; labelBlock?: Block }>[]
    groups: readonly Group[]
  }>) => {
    const part = erPartIds(model.entities.map(entity => entity.id), model.groups.map(group => group.id)), keys = erRelationshipKeys(model.relationships)
    return {
      items: [
        ...model.entities.map(entity => ({ id: entity.id, outline: erEntityRectId(part, entity.id), texts: blocks(entity.labelBlock, ...entity.attributes.length ? entity.attributeBlocks.flatMap(row => [row.keys, row.type, row.name, row.comment]) : [entity.emptyAttributeBlock]) })),
        ...model.groups.map(group => ({ id: group.id, texts: groupTexts(group) })),
      ],
      relations: model.relationships.map((rel, at) => ({ id: part(`rel:${keys[at]}`), from: rel.entity1, to: rel.entity2, ...none, texts: blocks(rel.labelBlock) })),
    }
  },
  requirement: (model: Readonly<{
    nodes: readonly Readonly<{ id: string; header: Block; rows: readonly Readonly<{ block: Block }>[] }>[]
    edges: readonly Readonly<{ id: string; type: string; src: string; dst: string; label?: Block }>[]
  }>, _view, part = requirementPartIds(model)) => ({
    items: model.nodes.map(node => ({ id: node.id, outline: requirementFrameId(part, node.id), texts: blocks(node.header, ...node.rows.map(row => row.block)) })),
    // A containment is marked at its container; every other relation at its target.
    relations: model.edges.map(edge => ({ from: edge.src, to: edge.dst, start: edge.type === 'contains', end: edge.type !== 'contains', texts: blocks(edge.label) })),
  }),
  c4: (model: Readonly<{
    nodes: readonly Readonly<{ id: string; labelBlock: Block }>[]
    groups: readonly C4Group[]
    edges: readonly Readonly<{ source: string; target: string; label?: string; labelBlock?: Block; hasArrowStart?: boolean; hasArrowEnd?: boolean; style?: string }>[]
  }>) => {
    const groups: DrawnContentItem[] = []
    const visit = (group: C4Group): void => { groups.push({ id: group.id, texts: blocks(group.labelBlock) }); group.children.forEach(visit) }
    model.groups.forEach(visit)
    return {
      items: [...model.nodes.map(node => ({ id: node.id, texts: blocks(node.labelBlock) })), ...groups],
      relations: model.edges.map(edge => ({ from: edge.source, to: edge.target, start: !!edge.hasArrowStart, end: !!edge.hasArrowEnd, texts: edge.label ? blocks(edge.labelBlock) : [], ...(edge.style === 'invisible' ? { hidden: true } : {}) })),
    }
  },
  gitgraph: (model: Readonly<{
    commits: readonly Readonly<{ id: string; labelBlock?: Block; tagBlocks: readonly Block[] }>[]
    branches: readonly Readonly<{ name: string; labelBlock?: Block }>[]
    edges: readonly Readonly<{ from: string; to: string }>[]
    showBranches: boolean; showCommitLabel: boolean
  }>) => {
    const branchIds = gitBranchIds(model)
    return {
      items: [
        ...model.commits.map(commit => ({ id: commit.id, outline: gitCommitShapeId(commit.id), texts: blocks(model.showCommitLabel ? commit.labelBlock : undefined, ...commit.tagBlocks) })),
        // A branch is drawn, with its name, where branches are shown.
        ...model.showBranches ? model.branches.map(branch => ({ id: branchIds.get(branch.name)!, texts: blocks(branch.labelBlock) })) : [],
      ],
      relations: model.edges.map(edge => ({ from: edge.from, to: edge.to, ...none, texts: [] })),
    }
  },
  sankey: (model: Readonly<{ nodes: readonly Readonly<{ label: string; labelBlock: Block }>[] }>, view) => ({
    items: model.nodes.map(node => ({ id: node.label, texts: blocks(node.labelBlock) })),
    relations: view.edges.map(edge => ({ from: edge.from, to: edge.to, ...none, texts: [] })),
  }),
  // An icon without a glyph is drawn as its fallback text.
  mindmap: (model: Readonly<{ nodes: readonly Readonly<{ id: string; label: string; labelBlock?: Block; iconFallbackBlock?: Block }>[]; edges: readonly Readonly<{ from: string; to: string }>[] }>) => ({
    items: model.nodes.map(node => ({ id: node.id, texts: [...node.label ? node.labelBlock ? blocks(node.labelBlock) : [node.label] : [], ...blocks(node.iconFallbackBlock)] })),
    relations: model.edges.map(edge => ({ from: edge.from, to: edge.to, ...none, texts: [] })),
  }),
  kanban: (model: Readonly<{ columns: readonly (KanbanCard & Readonly<{ tasks: readonly KanbanCard[] }>)[] }>) => ({
    items: model.columns.flatMap(column => [column, ...column.tasks]).map(card => ({ id: card.id, texts: blocks(...card.texts.map(text => text.block)) })),
    relations: [],
  }),
  architecture: (model: Readonly<{
    groups: readonly ArchitectureItem[]; services: readonly ArchitectureItem[]; junctions: readonly Readonly<{ id: string }>[]
    edges: readonly Readonly<{ source: Readonly<{ id: string }>; target: Readonly<{ id: string }>; hasArrowStart: boolean; hasArrowEnd: boolean; labelBlock?: Block }>[]
  }>) => ({
    items: [
      ...architectureGroups(model.groups).map(group => architectureItem(group)),
      ...model.services.map(service => architectureItem(service, architectureServiceOutlineId(service.id))),
    ].concat(model.junctions.map(junction => ({ id: junction.id, texts: [] }))),
    relations: model.edges.map(edge => ({ from: edge.source.id, to: edge.target.id, start: edge.hasArrowStart, end: edge.hasArrowEnd, texts: blocks(edge.labelBlock) })),
  }),
  eventmodeling: (model: Readonly<{
    lanes: readonly Readonly<{ id: string; block: Block }>[]; nodes: readonly Readonly<{ id: string; block: Block }>[]; edges: readonly Readonly<{ from: string; to: string }>[]
  }>) => ({
    items: [...model.lanes, ...model.nodes].map(item => ({ id: item.id, texts: blocks(item.block) })),
    // Every flow is drawn toward its target.
    relations: model.edges.map(edge => ({ from: edge.from, to: edge.to, start: false, end: true, texts: [] })),
  }),
  treemap: (model: Readonly<{ cells: readonly Readonly<{ node: Readonly<{ id: string }>; width: number; height: number; label?: Block; valueLabel?: Block }>[] }>) => ({
    // A cell with no area is drawn as nothing.
    items: model.cells.map(cell => ({ id: cell.node.id, texts: blocks(cell.label, cell.valueLabel), ...(cell.width <= 0 || cell.height <= 0 ? { outline: false as const } : {}) })),
    relations: [],
  }),
  venn: (model: Readonly<{ labels: readonly Readonly<{ ownerId: string; block: Block }>[] }>, view) => ({
    // A set is its circle; an intersection or a text node is its label alone.
    items: view.nodes.map(node => ({ id: node.id, texts: blocks(...model.labels.filter(label => label.ownerId === node.id).map(label => label.block)), ...(node.shape === 'text' ? { outline: false as const } : {}) })),
    relations: [],
  }),
  ishikawa: (model: Readonly<{ nodes: readonly Readonly<{ node: Readonly<{ id: string }>; block: Block; depth: number }>[] }>, view) => ({
    // A cause is its text on its bone; only the effect has a head.
    items: model.nodes.map(node => ({ id: node.node.id, texts: blocks(node.block), ...(node.depth > 0 ? { outline: false as const } : {}) })),
    relations: view.edges.map(edge => ({ from: edge.from, to: edge.to, ...none, texts: [] })),
  }),
  wardley: (model: Readonly<{
    nodes: readonly Readonly<{ id: string; label?: Readonly<{ block: Block }> }>[]
    edges: readonly Readonly<{ from: string; to: string; flow?: string }>[]
  }>, view) => ({
    items: [...model.nodes.map(node => ({ id: node.id, outline: wardleyMarkId(node.id), texts: blocks(node.label?.block) })), ...view.groups.map(group => ({ id: group.id, texts: group.label ? [group.label] : [] }))],
    relations: model.edges.map((edge, at) => ({ from: edge.from, to: edge.to, start: edge.flow === 'backward' || edge.flow === 'bidirectional', end: edge.flow === 'forward' || edge.flow === 'bidirectional', texts: view.edges[at]?.label?.text ? [view.edges[at]!.label!.text] : [] })),
  }),
  cynefin: (model: Readonly<{
    domains: readonly Readonly<{ heading: Readonly<{ id: string; block: Block }>; items: readonly Readonly<{ id: string; block: Block }>[] }>[]
    transitions: readonly Readonly<{ from: string; to: string; label?: Readonly<{ block: Block }> }>[]
  }>, view) => ({
    // A domain is its quadrant and heading; an item is its text.
    items: model.domains.flatMap((domain, at) => [{ id: view.groups[at]!.id, texts: blocks(domain.heading.block) }, ...domain.items.map(item => ({ id: item.id, texts: blocks(item.block), outline: false as const }))]),
    relations: model.transitions.map(transition => ({ from: transition.from, to: transition.to, start: false, end: true, texts: blocks(transition.label?.block) })),
  }),
  treeview: (model: Readonly<{ rows: readonly Readonly<{ node: Readonly<{ id: string }>; label: Block; description?: Block; icon?: Block }>[] }>, view) => ({
    // A row is its text and, where it has one, its icon (a glyph's fallback letter).
    items: model.rows.map(row => ({ id: row.node.id, texts: blocks(row.icon, row.label, row.description), outline: false as const })),
    relations: view.edges.map(edge => ({ from: edge.from, to: edge.to, ...none, texts: [] })),
  }),
  railroad: (model: Readonly<{ rules: readonly Readonly<{ id: string; name: Block }>[]; labels: readonly Readonly<{ ruleId: string; block: Block }>[] }>) => ({
    items: model.rules.map(rule => ({ id: rule.id, texts: blocks(rule.name, ...model.labels.filter(label => label.ruleId === rule.id).map(label => label.block)) })),
    relations: [],
  }),
  usecase: (model: Readonly<{
    nodes: readonly Readonly<{ id: string; labelBlock?: Block }>[]; groups: readonly Readonly<{ id: string; labelBlock?: Block }>[]
    edges: readonly Readonly<{ source: string; target: string; label?: string; labelBlock?: Block; hasArrowStart: boolean; hasArrowEnd: boolean; style?: string }>[]
    body: Readonly<{ nodes: readonly Readonly<{ id: string; kind: string; icon?: string }>[] }>
  }>) => {
    // An actor names its icon under its figure.
    const icons = new Map(model.body.nodes.flatMap(node => node.kind === 'actor' && node.icon ? [[node.id, `[${node.icon}]`] as const] : []))
    return {
    items: [...model.nodes, ...model.groups].map(item => ({ id: item.id, texts: [...icons.has(item.id) ? [icons.get(item.id)!] : [], ...blocks(item.labelBlock)] })),
    relations: model.edges.map(edge => ({ from: edge.source, to: edge.target, start: edge.hasArrowStart, end: edge.hasArrowEnd, texts: edge.label ? blocks(edge.labelBlock) : [], ...(edge.style === 'invisible' ? { hidden: true } : {}) })),
    }
  },
  block: (model: Readonly<{
    nodes: readonly Readonly<{ id: string; block: Readonly<{ type: string }>; label?: Block }>[]
    edges: readonly Readonly<{ start: string; end: string; arrowTypeStart?: string; arrowTypeEnd?: string; labelBlock?: Block }>[]
  }>) => ({
    // A space holds a cell and draws nothing.
    items: model.nodes.filter(node => node.block.type !== 'space').map(node => ({ id: node.id, texts: blocks(node.label) })),
    // An arrow of a kind the block painter has a marker for is drawn.
    relations: model.edges.map(edge => ({ from: edge.start, to: edge.end, start: BLOCK_ARROWS.has(edge.arrowTypeStart!), end: BLOCK_ARROWS.has(edge.arrowTypeEnd!), texts: blocks(edge.labelBlock) })),
  }),
  packet: (model: Readonly<{ fields: readonly Readonly<{ id: string; labelBlock: Block; bitLabels: readonly Readonly<{ block: Block }>[] }>[] }>) => ({
    // A field shows its name and its first and last bit numbers.
    items: model.fields.map(field => ({ id: field.id, texts: blocks(field.labelBlock, ...field.bitLabels.map(label => label.block)) })),
    relations: [],
  }),
  journey: (model: Readonly<{ sections: readonly Readonly<{ id: string; framed: boolean; block?: Block; tasks: readonly Readonly<{ id: string; block?: Block }>[] }>[] }>, view) => {
    // A section without a title frames nothing. A section or task shows the
    // block its model measured.
    const unframed = new Set(model.sections.filter(section => !section.framed).map(section => section.id)), list = projectedList(view)
    const shown = new Map<string, Block>()
    for (const section of model.sections) {
      if (section.block) shown.set(section.id, section.block)
      for (const task of section.tasks) if (task.block) shown.set(task.id, task.block)
    }
    return { ...list, items: list.items.filter(item => !unframed.has(item.id)).map(item => shown.has(item.id) && item.texts?.length ? { ...item, texts: blocks(shown.get(item.id)) } : item) }
  },
  // Charts. A chart's data marks take ids its painter makes from their
  // labels, which its model does not key, so a chart's list counts its data
  // marks by role and holds every text it shows. A Timeline keys its periods
  // and events.
  pie: (model: Readonly<{ title?: Readonly<{ block: Block }>; slices: readonly Readonly<{ pctLabel?: Readonly<{ block: Block }> }>[]; legend: readonly Readonly<{ block: Block }>[] }>) => ({
    items: [], relations: [],
    texts: blocks(...model.slices.map(slice => slice.pctLabel?.block), ...model.legend.map(entry => entry.block)),
    marks: { 'pie-slice': model.slices.length, legend: model.legend.length },
  }),
  gantt: (model: Readonly<{
    titleBlock?: Block; emptyLabel?: Block; compact: boolean; topAxis: boolean; sections: readonly Readonly<{ labelBlock?: PixelTextBlock }>[]; bars: readonly Readonly<{ labelBlock?: PixelTextBlock; milestoneX?: number }>[]
    ticks: readonly Readonly<{ labelBlock?: Block }>[]; verts: readonly Readonly<{ labelBlock?: Block }>[]
  }>) => {
    // A section's label, and a task's outside the compact form, is drawn a line at a time.
    const lines = (block: PixelTextBlock | undefined, whole = false): (Block | undefined)[] => !block || whole ? [block] : block.lineBlocks.map((_, at) => pixelTextLine(block, at))
    const milestones = model.bars.filter(bar => bar.milestoneX !== undefined).length
    return {
      items: [], relations: [],
      // Each tick is labelled below the plot, and above it too under `topAxis`.
      ...(model.titleBlock ? { title: model.titleBlock.prepared } : {}),
      texts: blocks(model.emptyLabel, ...model.ticks.flatMap(tick => model.topAxis ? [tick.labelBlock, tick.labelBlock] : [tick.labelBlock]), ...model.sections.flatMap(section => lines(section.labelBlock)), ...model.bars.flatMap(bar => lines(bar.labelBlock, model.compact)), ...model.verts.map(vert => vert.labelBlock)),
      marks: { task: model.bars.length - milestones, milestone: milestones },
    }
  },
  // A point label with no room is not drawn (labelHidden).
  quadrant: (model: Readonly<{
    title?: Readonly<{ block: Block }>; regions: readonly Readonly<{ labelBlock?: Block }>[]; points: readonly Readonly<{ labelBlock?: Block; labelHidden?: boolean }>[]; axisLabels: readonly Readonly<{ block: Block }>[]
  }>) => ({
    items: [], relations: [],
    texts: blocks(...model.regions.map(region => region.labelBlock), ...model.points.map(point => point.labelHidden ? undefined : point.labelBlock), ...model.axisLabels.map(label => label.block)),
    marks: { point: model.points.length, plate: model.regions.length },
  }),
  xychart: (model: Readonly<{
    title?: Readonly<{ block: Block }>; xAxis: XYAxis; yAxis: XYAxis; bars: readonly unknown[]; lines: readonly Readonly<{ points: readonly Readonly<{ textBlock?: Block }>[] }>[]
    legend: readonly Readonly<{ block?: Block }>[]; dataLabels: readonly Readonly<{ block?: Block }>[]
  }>) => ({
    items: [], relations: [],
    texts: blocks(...[model.xAxis, model.yAxis].flatMap(axis => [...axis.ticks.map(tick => tick.block), axis.title?.block]), ...model.legend.map(entry => entry.block), ...model.dataLabels.map(label => label.block), ...model.lines.flatMap(line => line.points.map(point => point.textBlock))),
    // A line of one point is its dot alone.
    marks: { bar: model.bars.length, series: model.lines.filter(line => line.points.length >= 2).length },
  }),
  radar: (model: Readonly<{
    title?: Readonly<{ block: Block }>; axes: readonly Readonly<{ block: Block }>[]; curves: readonly Parameters<typeof radarCurveDrawn>[0][]; tickLabels: readonly Readonly<{ block: Block }>[]; legend: readonly Readonly<{ block: Block }>[]
  }>) => ({
    items: [], relations: [],
    texts: blocks(...model.tickLabels.map(tick => tick.block), ...model.axes.map(axis => axis.block), ...model.legend.map(entry => entry.block)),
    marks: { 'pie-slice': model.curves.filter(radarCurveDrawn).length },
  }),
  timeline: (model: Readonly<{
    title?: Readonly<{ block: Block }>
    sections: readonly Readonly<{ block?: Block; periods: readonly Readonly<{ id: string; block: Block; events: readonly Readonly<{ id: string; block?: Block; text: string }>[] }>[] }>[]
  }>) => ({
    items: model.sections.flatMap(section => section.periods).flatMap(period => [{ id: period.id, texts: blocks(period.block) }, ...period.events.map(event => ({ id: event.id, texts: event.block ? blocks(event.block) : [event.text] }))]),
    relations: [],
    texts: blocks(...model.sections.map(section => section.block)),
  }),
  sequence: (model: SequenceModel) => sequenceList(model),
  zenuml: (model: SequenceModel) => sequenceList(model),
}

type C4Group = Readonly<{ id: string; labelBlock?: Block; children: readonly C4Group[] }>
type KanbanCard = Readonly<{ id: string; texts: readonly Readonly<{ block: Block }>[] }>
type ArchitectureItem = Readonly<{ id: string; labelBlock?: Block; iconFallbackBlock?: Block; iconText?: string; iconTextBlock?: Block; children?: readonly ArchitectureItem[] }>
const architectureItem = (item: ArchitectureItem, outline?: string): DrawnContentItem => ({
  id: item.id, texts: [...blocks(item.labelBlock, item.iconFallbackBlock), ...item.iconTextBlock ? blocks(item.iconTextBlock) : item.iconText !== undefined ? [item.iconText] : []], ...(outline ? { outline } : {}),
})
const architectureGroups = (groups: readonly ArchitectureItem[]): ArchitectureItem[] => groups.flatMap(group => [group, ...architectureGroups(group.children ?? [])])
const BLOCK_ARROWS: ReadonlySet<string> = new Set(['arrow_point', 'arrow_circle', 'arrow_cross'])

type XYAxis = Readonly<{ ticks: readonly Readonly<{ block?: Block }>[]; title?: Readonly<{ block?: Block }> }>

type SequenceModel = Readonly<{
  actors: readonly Readonly<{ id: string; external?: boolean; labelPosition: Readonly<{ block: Block }>; menuBlock?: Block }>[]
  messages: readonly Readonly<{ id?: string; from: string; to: string; label: string; labelPosition?: Readonly<{ block: Block }>; startHead: string; endHead: string }>[]
  notes: readonly Parameters<typeof noteSceneIds>[0][number][]
}>
/** A Sequence or ZenUML layout: each actor with its name and link menu, each
 * note, and each message between actors. An external endpoint (a ZenUML
 * caller outside the diagram) is not drawn. */
function sequenceList(model: SequenceModel): DrawnContentList {
  const notes = noteSceneIds(model.notes), messages = messageSceneIds(model.messages)
  return {
    items: [
      ...model.actors.filter(actor => !actor.external).map(actor => ({ id: actor.id, texts: blocks(actor.labelPosition.block, actor.menuBlock) })),
      ...model.notes.map((note, at) => ({ id: notes[at]!, texts: note.block ? blocks(note.block) : [note.text] })),
    ],
    relations: model.messages.map((message, at) => ({
      id: messages[at]!, from: message.from, to: message.to, start: message.startHead !== 'none', end: message.endHead !== 'none', texts: message.label ? blocks(message.labelPosition?.block) : [],
    })),
  }
}

/** The list a projection gives: its nodes and groups with their labels, and
 * its edges with theirs and no arrowheads. */
function projectedList(view: View): DrawnContentList {
  const items: DrawnContentItem[] = []
  for (const node of view.nodes) items.push({ id: node.id, texts: node.label && node.labelVisibility === undefined ? [node.label] : [] })
  for (const group of view.groups) items.push({ id: group.id, texts: group.label ? [group.label] : [] })
  const relations = view.edges.map((edge): DrawnContentRelation => ({ from: edge.from, to: edge.to, ...none, texts: edge.label?.text ? [edge.label.text] : [], ...(edge.visibility === 'hidden' ? { hidden: true } : {}) }))
  return { items, relations }
}

/** The content list of a built-in family's layout, read from its positioned
 * model and the projection its final family check certified. */
export function layoutContentList(family: string, view: View, positioned: unknown): DrawnContentList | undefined {
  if (family.startsWith('family:')) return undefined
  const list = FAMILY_LISTS[family]
  const title = layoutTitle((positioned as Readonly<{ title?: unknown }>).title)
  return { ...(title === undefined ? {} : { title }), ...list ? list(positioned as never, view) : projectedList(view) }
}

/** The title a positioned layout holds, which its painter draws: every
 * built-in family keeps it as `title`, with the block it measured, else its
 * text (Gantt keeps its block beside it, and lists that). */
function layoutTitle(title: unknown): DrawnText | undefined {
  if (typeof title === 'string') return title
  if (typeof title !== 'object' || title === null) return undefined
  const { block, text } = title as Readonly<{ block?: Block; text?: unknown }>
  return block ? block.prepared : typeof text === 'string' ? text : undefined
}
