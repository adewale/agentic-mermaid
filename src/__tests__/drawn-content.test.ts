// Drawn content: a drawing shows each node, container, relation, arrowhead
// and label of its layout exactly once, with its text (src/scene/drawn-content.ts).
// Each wrong drawing below is refused where the drawing is produced: the
// Scene a layout lowers to, and the direct drawing written from the same
// producer. The sources hold paint the author hid (an invisible link,
// `stroke:none`, a relation without an arrowhead), which is drawn as listed.
import { describe, expect, spyOn, test } from 'bun:test'
import '../index.ts'
import { verifyMermaid } from '../agent/index.ts'
import { runCli } from '../cli/index.ts'
import { renderMermaidSVG } from '../index.ts'
import { resolveRenderRequestForExecution, resolvedFamilyRenderContextOf, resolvedRenderExecutionPlanOf } from '../render-contract.ts'
import { positionResolvedFamily } from '../positioning.ts'
import { directDrawingOf, type DrawingFactory, type DrawingProducer } from '../scene/drawing.ts'
import { drawDirect } from '../scene/direct-drawing.ts'
import * as drawnContent from '../scene/drawn-content.ts'
import { assertDrawnContent, DrawnContentError, tallySceneContent, type DrawnContentList } from '../scene/drawn-content.ts'
import type { SceneNode } from '../scene/ir.ts'
import { tipAnchoredArrow } from '../scene/marker-resources.ts'
import { positionedDrawnContent, retainedPositionedScene } from '../scene/positioned.ts'
import { withRequestLocalCaches } from '../shared/request-local.ts'
import { captureCli } from './helpers/cli-capture.ts'
import { useTempDirs } from './helpers/temp-dir.ts'

/** Each source names, by its painted text, the two item labels, the two
 * relation labels and the listed part (a note, member, attribute or title)
 * the mutations change; `item` is the id of the first labelled item. */
interface Case {
  readonly source: string
  readonly item?: string
  readonly items?: readonly [string, string]
  readonly relations?: readonly [string, string]
  readonly part?: string
  /** The role of a chart's data marks, which its list counts. */
  readonly data?: string
  /** Whether the family draws arrowheads on its relations. */
  readonly heads?: false
}
const SOURCES = {
  flowchart: { source: 'flowchart LR\n  A[Start] -->|go| B{Check}\n  B -->|retry| C[Done]\n  B --- D[Wait]\n  C ~~~ D\n  linkStyle 1 stroke:none', item: 'A', items: ['Start', 'Check'], relations: ['go', 'retry'] },
  state: { source: 'stateDiagram-v2\n  [*] --> Draft\n  Draft --> Review : submit\n  Review --> Draft : revise\n  Review --> [*]\n  note right of Draft : a note', item: 'Draft', items: ['Draft', 'Review'], relations: ['submit', 'revise'], part: 'a note' },
  class: { source: 'classDiagram\n  class Animal {\n    +int age\n  }\n  Animal <|-- Duck : evolves\n  Animal <|-- Fish : swims\n  Animal -- Zebra', item: 'Animal', items: ['Animal', 'Duck'], relations: ['evolves', 'swims'], part: '+int age' },
  sequence: { source: 'sequenceDiagram\n  Alice->>John: Hello\n  John-->>Alice: Great\n  Alice->John: plain\n  Note right of John: a note', item: 'Alice', items: ['Alice', 'John'], relations: ['Hello', 'Great'], part: 'a note' },
  er: { source: 'erDiagram\n  CUSTOMER ||--o{ ORDER : places\n  ORDER ||--|{ ITEM : contains\n  CUSTOMER {\n    string name\n  }', item: 'CUSTOMER', items: ['CUSTOMER', 'ORDER'], relations: ['places', 'contains'], part: 'name', heads: false },
  pie: { source: 'pie title Pets\n  "Dogs" : 3\n  "Cats" : 5', part: 'Pets', data: 'pie-slice' },
} as const satisfies Record<string, Case>
type Family = keyof typeof SOURCES

const MUTATIONS = [
  'blank', 'drop relation', 'drop arrowhead', 'add arrowhead', 'empty path', 'swap labels', 'duplicate id',
  'drop relation label', 'swap relation labels', 'duplicate label', 'append to label', 'drop outline', 'drop part', 'drop data mark',
] as const
type Mutation = typeof MUTATIONS[number]
/** The mutations a case has the parts for. */
function applicable(spec: Case, mutation: Mutation): boolean {
  switch (mutation) {
    case 'blank': return true
    case 'drop arrowhead': return spec.relations !== undefined && spec.heads !== false
    case 'drop relation': case 'add arrowhead': case 'empty path': case 'drop relation label': case 'swap relation labels': return spec.relations !== undefined
    case 'swap labels': case 'duplicate id': case 'duplicate label': case 'append to label': case 'drop outline': return spec.items !== undefined
    case 'drop part': return spec.part !== undefined
    case 'drop data mark': return spec.data !== undefined
  }
}

const RELATION_ROLES = new Set(['edge', 'relationship', 'message'])
type Connector = Extract<SceneNode, { kind: 'connector' }>
type Text = Extract<SceneNode, { kind: 'text' }>
const isRelation = (node: SceneNode): node is Connector =>
  node.kind === 'connector' && !!node.identity && RELATION_ROLES.has(node.identity.role) && node.identity.from !== undefined && node.lineStyle !== 'invisible'
function walk(parts: readonly SceneNode[], visit: (node: SceneNode, within: readonly string[]) => void, within: readonly string[] = []): void {
  for (const node of parts) {
    visit(node, within)
    if (node.kind === 'group') walk(node.children.map(child => child.node), visit, node.identity ? [...within, node.identity.id] : within)
  }
}
/** The parts with `change` applied to every node, depth first from the root;
 * a change may drop a node or put several in its place. */
function rewrite(parts: readonly SceneNode[], change: (node: SceneNode, within: readonly string[]) => SceneNode | readonly SceneNode[] | undefined, within: readonly string[] = []): SceneNode[] {
  return parts.flatMap((node): SceneNode[] => {
    const next = change(node, within)
    if (!next) return []
    if (Array.isArray(next)) return [...next] as SceneNode[]
    const one = next as SceneNode
    if (one.kind !== 'group') return [one]
    const inner = one.identity ? [...within, one.identity.id] : within
    return [{ ...one, children: one.children.flatMap(child => rewrite([child.node], change, inner).map(each => ({ ...child, node: each }))) }]
  })
}
/** A text mark that paints `text` instead, written from its source text. */
const painting = (node: Text, text: string): Text => ({ ...node, text, block: undefined, measurement: 'fallback', spans: undefined })
const shows = (node: SceneNode, text: string | undefined): node is Text => node.kind === 'text' && text !== undefined && node.text === text
/** An arrowhead a mutation adds. */
const ADDED = tipAnchoredArrow('added-arrow', { width: 7, height: 7 }, 'end', { fill: '#000' }, 'userSpaceOnUse')
const headedOf = (relations: readonly Connector[]) => relations.find(each => each.markers.end || each.markers.start)
/** The relation a mutation adds a head to: one drawn without any, or else
 * one without a start head. */
const bareOf = (relations: readonly Connector[]) => relations.find(each => !each.markers.end && !each.markers.start) ?? relations.find(each => !each.markers.start)!
const withHead = <M extends { start?: unknown; end?: unknown }>(markers: M): M => markers.end ? { ...markers, start: ADDED } : { ...markers, end: ADDED }

/** The relations drawn between two listed items. */
function listedRelations(parts: readonly SceneNode[], list: DrawnContentList): Connector[] {
  const items = new Set(list.items.map(item => item.id)), relations: Connector[] = []
  walk(parts, node => { if (isRelation(node) && items.has(node.identity!.from!) && items.has(node.identity!.to!)) relations.push(node) })
  return relations
}

function mutateScene(mutation: Mutation, spec: Case, parts: readonly SceneNode[], list: DrawnContentList): SceneNode[] {
  const relations = listedRelations(parts, list)
  const edge = relations[0]!, headed = headedOf(relations)!, bare = bareOf(relations)
  const [a, b] = spec.items ?? [], [r, s] = spec.relations ?? []
  const text = (shown: string | undefined) => { let found: Text | undefined; walk(parts, node => { if (!found && shows(node, shown)) found = node }); return found! }
  switch (mutation) {
    case 'blank': return parts.filter(node => node.kind === 'document')
    case 'drop relation': return rewrite(parts, node => node === edge ? undefined : node)
    case 'drop arrowhead': return rewrite(parts, node => node === headed ? { ...headed, markers: { mid: headed.markers.mid } } : node)
    // A relation is drawn with a head its layout does not hold.
    case 'add arrowhead': return rewrite(parts, node => node === bare ? { ...bare, markers: withHead(bare.markers) } : node)
    case 'empty path': return rewrite(parts, node => node === edge ? { ...edge, route: { ...edge.route, geometry: { kind: 'polyline', points: [] } } } : node)
    case 'swap labels': { const [x, y] = [text(a), text(b)]; return rewrite(parts, node => node === x ? painting(x, b!) : node === y ? painting(y, a!) : node) }
    case 'duplicate id': { let group: SceneNode | undefined; walk(parts, node => { if (!group && node.kind === 'group' && node.identity?.id === spec.item) group = node }); return [...parts.slice(0, -1), group!, parts.at(-1)!] }
    case 'drop relation label': return rewrite(parts, node => shows(node, r) ? undefined : node)
    case 'swap relation labels': return rewrite(parts, node => shows(node, r) ? painting(node, s!) : shows(node, s) ? painting(node, r!) : node)
    case 'duplicate label': { const x = text(a); return rewrite(parts, node => node === x ? [x, x] : node) }
    case 'append to label': { const x = text(a); return rewrite(parts, node => node === x ? painting(x, `${a}line`) : node) }
    // Every mark of the item's own but its text.
    case 'drop outline': return rewrite(parts, (node, within) => node.kind !== 'group' && node.kind !== 'text' && (within.includes(spec.item!) || node.owner?.id === spec.item) ? undefined : node)
    case 'drop part': return rewrite(parts, node => shows(node, spec.part) ? undefined : node)
    case 'drop data mark': { let mark: SceneNode | undefined; walk(parts, node => { if (!mark && node.kind === 'shape' && node.identity?.role === spec.data) mark = node }); return rewrite(parts, node => node === mark ? undefined : node) }
  }
}

function positioned(source: string) {
  const request = resolveRenderRequestForExecution(source, { embedFontImport: false }, 'svg')
  const family = resolvedRenderExecutionPlanOf(request).family
  const layout = positionResolvedFamily(family.id, request)
  return { request, family, layout, list: positionedDrawnContent(request, layout)! }
}
const refusedScene = (source: string, mutate: (parts: readonly SceneNode[], list: DrawnContentList) => SceneNode[]) => withRequestLocalCaches(() => {
  const { request, layout, list } = positioned(source)
  const scene = retainedPositionedScene(request, layout)
  // The unmutated Scene is the one lowering admitted.
  expect(() => assertDrawnContent(list, tallySceneContent(scene.parts))).not.toThrow()
  expect(() => assertDrawnContent(list, tallySceneContent(mutate(scene.parts, list)))).toThrow(DrawnContentError)
})

describe('a Scene that does not draw its layout is refused', () => {
  for (const family of Object.keys(SOURCES) as Family[]) {
    const spec: Case = SOURCES[family]
    test.each(MUTATIONS.filter(mutation => applicable(spec, mutation)))(`${family}: %s`, mutation => refusedScene(spec.source, (parts, list) => mutateScene(mutation, spec, parts, list)))
  }
  // A label is compared whole: a prefix, a parser-looking run or a lone
  // punctuation mark painted as another text is refused.
  test.each([['On', 'Online'], ['if a<b then c>d', 'if ad'], ['?', '!']])('a label %p painted as %p', (listed, painted) =>
    refusedScene(`flowchart LR\n  A["${listed}"] --> B[Other]`, parts => rewrite(parts, node => shows(node, listed) ? painting(node, painted) : node)))
  // Parallel relations are told apart by their ids.
  test.each([
    ['Flowchart', 'flowchart LR\n  A -->|x| B\n  A -->|y| B'],
    ['Sequence', 'sequenceDiagram\n  A->>B: x\n  A->>B: y'],
    ['Class', 'classDiagram\n  A --> B : x\n  A --> B : y'],
    ['ER', 'erDiagram\n  A ||--o{ B : x\n  A ||--o{ B : y'],
    ['ZenUML', 'zenuml\n  A->B: x\n  A->B: y'],
  ])('%s parallel relations that trade labels', (_family, source) => refusedScene(source, parts =>
    rewrite(parts, node => shows(node, 'x') ? painting(node, 'y') : shows(node, 'y') ? painting(node, 'x') : node)))
  // An item whose outline is one of several marks of its own (a box with
  // dividers, a service card under its outline) loses that mark alone.
  test.each([
    ['a Class box', 'classDiagram\n  class A {\n    +int x\n    +go()\n  }', 'class:A:box'],
    ['an ER entity', 'erDiagram\n  A {\n    string x PK\n  }', 'entity-rect:A'],
    ['a GitGraph commit', 'gitGraph\n  commit id:"a"\n  commit', 'a:shape'],
    ['an Architecture service', 'architecture-beta\n  service a(server)[A]', 'service-outline:a'],
    ['a Requirement', 'requirementDiagram\n  requirement r {\n    id: 1\n  }', 'frame:r'],
    ['a Wardley component', 'wardley-beta\n  component A [0.5, 0.5]\n  anchor B [0.9, 0.2]\n  A -> B', 'A:mark'],
  ])('%s drawn without its outline', (_name, source, outline) => refusedScene(source, parts => rewrite(parts, node => node.id === outline ? undefined : node)))
  // Every family that draws a title lists it: dropped or drawn twice, it is
  // refused.
  const titled = (body: string) => `---\ntitle: The Title\n---\n${body}`
  test.each([
    ['Flowchart', titled('flowchart LR\n  A --> B')],
    ['State', titled('stateDiagram-v2\n  A --> B')],
    ['Swimlane', titled('swimlane-beta LR\nsubgraph L1[Lane]\n  A --> B\nend')],
    ['Agentflow', titled('agentflow-beta\n  A --> B')],
    ['Class', titled('classDiagram\n  A --> B')],
    ['ER', titled('erDiagram\n  A ||--o{ B : has')],
    ['Sequence', titled('sequenceDiagram\n  A->>B: hi')],
    ['ZenUML', titled('zenuml\n  A->B: hi')],
    ['Mindmap', titled('mindmap\n  root\n    a')],
    ['C4', 'C4Context\n  title The Title\n  Person(a, "A")'],
    ['Kanban', titled('kanban\n  Todo\n    t[Task]')],
    ['Wardley', 'wardley-beta\n  title The Title\n  component A [0.5, 0.5]'],
    ['GitGraph', titled('gitGraph\n  commit')],
    ['Journey', 'journey\n  title The Title\n  section S\n    Task: 3: Me'],
    ['Timeline', 'timeline\n  title The Title\n  2020 : a'],
    ['Pie', 'pie title The Title\n  "a" : 1'],
    ['Quadrant', 'quadrantChart\n  title The Title\n  A: [0.3, 0.6]'],
    ['XY chart', 'xychart\n  title "The Title"\n  x-axis [a, b]\n  bar [1, 2]'],
    ['Radar', 'radar-beta\n  title The Title\n  axis a, b, c\n  curve k{1, 2, 3}'],
    ['Sankey', titled('sankey-beta\n  A,B,1')],
    ['Gantt', 'gantt\n  title The Title\n  dateFormat YYYY-MM-DD\n  section S\n  Task :a1, 2024-01-01, 3d'],
    ['Architecture', 'architecture-beta\n  title The Title\n  service a(server)[A]'],
    ['Requirement', titled('requirementDiagram\n  requirement r {\n    id: 1\n  }')],
    ['Block', titled('block-beta\n  a b')],
    ['Packet', titled('packet-beta\n  0-15: "Source"')],
    ['Treemap', titled('treemap-beta\n  "a": 3')],
    ['Venn', titled('venn-beta\n  set A')],
    ['Ishikawa', titled('ishikawa-beta\n  Problem\n    Cause')],
    ['Railroad', titled('railroad-beta\nentry = terminal("a");')],
    ['Tree view', titled('treeView-beta\n  root\n    a')],
    ['Cynefin', titled('cynefin-beta\ncomplex\n  "Explore"')],
    ['Event modeling', titled('eventmodeling\n  tf 01 cmd Cmd')],
    ['Use case', titled('usecase-beta\n  actor A\n  A --> U')],
  ])('%s: its title dropped or drawn twice', (_family, source) => {
    const title = (node: SceneNode) => node.kind === 'text' && node.role === 'title'
    refusedScene(source, parts => rewrite(parts, node => title(node) ? undefined : node))
    refusedScene(source, parts => rewrite(parts, node => title(node) ? [node, node] : node))
  })
  // A note's leader and a call from outside a ZenUML diagram (the relation
  // with the end named here), dropped or drawn twice.
  test.each([
    ['a State note', 'stateDiagram-v2\n  Draft --> Review\n  note right of Draft : a note', 'state-note:note#0'],
    ['a Class note', 'classDiagram\n  class Animal\n  note for Animal "a note"', 'class-note:0'],
    ['a ZenUML caller outside', 'zenuml\n  A.method()', 'zenuml:outside'],
  ])('%s: its connector dropped or drawn twice', (_name, source, end) => {
    const ends = (node: SceneNode) => isRelation(node) && (node.identity!.from === end || node.identity!.to === end)
    refusedScene(source, parts => rewrite(parts, node => ends(node) ? undefined : node))
    refusedScene(source, parts => rewrite(parts, node => ends(node) ? [node, node] : node))
  })
})

describe('a direct drawing that does not draw its layout is refused', () => {
  // These families draw directly by default. Each mutation changes what the
  // producer hands the direct factory, or the document it returns.
  type Fragment = { kind: 'leaf'; node: SceneNode } | { kind: 'group'; identity?: { id: string } }
  const shown = (fields: { text?: string }, text: string | undefined) => text !== undefined && fields.text === text
  function mutateDrawing(mutation: Mutation, spec: Case, scene: readonly SceneNode[], list: DrawnContentList): <T>(marks: DrawingFactory<T>) => { marks: DrawingFactory<T>; parts: (parts: T[]) => T[] } {
    const relations = listedRelations(scene, list)
    const edge = relations[0]!, headed = headedOf(relations), bare = bareOf(relations)
    const [a, b] = spec.items ?? [], [r, s] = spec.relations ?? []
    const isItem = (fields: { identity?: unknown; open?: unknown }) => (fields.identity as { id?: string } | undefined)?.id === spec.item || (typeof fields.open === 'string' && fields.open.includes(` data-id="${spec.item}"`))
    return <T,>(marks: DrawingFactory<T>) => {
      const fragments = (parts: readonly unknown[]) => parts as Fragment[]
      const nothing = (id: string) => marks.documentContent({ id: `${id}:mutated`, role: 'chrome' }, '')
      const same = { marks, parts: (parts: T[]) => parts }
      const connector = (change: (fields: Parameters<DrawingFactory<T>['connector']>[0]) => Parameters<DrawingFactory<T>['connector']>[0]) => ({ ...same, marks: { ...marks, connector: (fields: Parameters<DrawingFactory<T>['connector']>[0]) => marks.connector(change(fields)) } })
      const text = (change: (fields: Parameters<DrawingFactory<T>['text']>[0]) => Parameters<DrawingFactory<T>['text']>[0] | undefined) => ({ ...same, marks: { ...marks, text: (fields: Parameters<DrawingFactory<T>['text']>[0]) => { const next = change(fields); return next ? marks.text(next) : nothing(fields.id) } } })
      const paint = (fields: Parameters<DrawingFactory<T>['text']>[0], shown: string) => ({ ...fields, text: shown, block: undefined, spans: undefined })
      switch (mutation) {
        case 'blank': return { marks, parts: parts => fragments(parts).filter(part => part.kind === 'leaf' && part.node.kind === 'document') as unknown as T[] }
        case 'drop relation': return { marks: { ...marks, connector: fields => fields.id === edge.id ? nothing(fields.id) : marks.connector(fields) }, parts: parts => parts }
        case 'drop arrowhead': return connector(fields => fields.id === headed!.id || fields.owner?.id === headed!.identity!.id ? { ...fields, markers: {} } : fields)
        case 'add arrowhead': return connector(fields => fields.id === bare.id ? { ...fields, markers: withHead(fields.markers ?? {}) } : fields)
        case 'empty path': return connector(fields => fields.id === edge.id ? { ...fields, geometry: { kind: 'polyline', points: [] } } : fields)
        case 'swap labels': return text(fields => shown(fields, a) ? paint(fields, b!) : shown(fields, b) ? paint(fields, a!) : fields)
        case 'duplicate id': return { marks, parts: parts => { const copy = fragments(parts).find(part => part.kind === 'group' && part.identity?.id === spec.item)!; return [...parts.slice(0, -1), copy as unknown as T, parts.at(-1)!] } }
        case 'drop relation label': return text(fields => shown(fields, r) ? undefined : fields)
        case 'swap relation labels': return text(fields => shown(fields, r) ? paint(fields, s!) : shown(fields, s) ? paint(fields, r!) : fields)
        case 'duplicate label': return { ...same, marks: { ...marks, group: fields => marks.group({ ...fields, children: fields.children.flatMap(child => { const part = child.node as unknown as Fragment; return part.kind === 'leaf' && part.node.kind === 'text' && part.node.text === a ? [child, child] : [child] }) } as never) } }
        case 'append to label': return text(fields => shown(fields, a) ? paint(fields, `${a}line`) : fields)
        case 'drop outline': return {
          ...same,
          marks: {
            ...marks,
            shape: fields => fields.owner?.id === spec.item ? nothing(fields.id) : marks.shape(fields),
            group: fields => isItem(fields) ? marks.group({ ...fields, children: fields.children.filter(child => { const part = child.node as unknown as Fragment; return part.kind === 'group' || part.node.kind === 'text' }) } as never) : marks.group(fields as never),
          },
        }
        case 'drop part': return text(fields => shown(fields, spec.part) ? undefined : fields)
        case 'drop data mark': { let dropped = false; return { ...same, marks: { ...marks, shape: fields => !dropped && fields.role === spec.data ? (dropped = true, nothing(fields.id)) : marks.shape(fields) } } }
      }
    }
  }
  for (const family of ['class', 'sequence', 'er', 'pie'] as const) {
    const spec: Case = SOURCES[family]
    test.each(MUTATIONS.filter(mutation => applicable(spec, mutation)))(`${family}: %s`, mutation => withRequestLocalCaches(() => {
      const { request, family: registered, layout, list } = positioned(spec.source)
      const producer = directDrawingOf(registered.lowerScene)!
      const context = { positioned: layout.positioned, colors: request.appearance.colors, resolved: resolvedFamilyRenderContextOf(request) }
      const draw = (chosen: DrawingProducer) => drawDirect(chosen, context, registered.id, undefined, true, false, false, list)
      expect(() => draw(producer)).not.toThrow()
      const change = mutateDrawing(mutation, spec, retainedPositionedScene(request, layout).parts, list)
      const mutated: DrawingProducer = (marks, drawn) => { const { marks: factory, parts } = change(marks); const document = producer(factory, drawn); return { ...document, parts: parts(document.parts) } }
      expect(() => draw(mutated)).toThrow(DrawnContentError)
    }))
  }
})

const ESCAPED_TAG = '&lt;i&gt;n &lt; 5'
// Beside the sources above: parts the family leaves undrawn by design, text a
// writer or a style changes, text the label parser leaves literal, and
// authored ids that resemble generated ones.
const UNREFUSED: Record<string, string> = {
  ...Object.fromEntries(Object.entries(SOURCES).map(([family, spec]) => [family, spec.source])),
  'journey section without a title': 'journey\n  Only task: 3: Me',
  'treemap section without room for its title': '---\nconfig:\n  treemap:\n    nodeHeight: 4.2\n---\ntreemap\n"Branch"\n  "Inner"\n    "Budget": 1\n  "Empty": 0',
  'kanban id of a generated label': 'kanban\nTodo\n  t[First]\n  t:text-0[Fourth]',
  'gitGraph commit named as a branch': 'gitGraph\n commit id:"branch:main"\n commit',
  'sankey title, which its layout lists': '---\ntitle: Flows\n---\nsankey-beta\n  title,B,1',
  'wrapped soft hyphen and markup': 'flowchart LR\n  A["A label long enough that it <i>wraps</i> on to a second line, extra\u00adordinary"] --> B',
  'character XML cannot carry': 'stateDiagram-v2\n  s1: x\ud83d\ude00y\n  s1 --> s2: a\udfffb',
  'text that only looks like a tag': 'flowchart LR\n  A["if a<b then c>d"] --> B["?"]',
  'ER entity named as a generated part': 'erDiagram\n  A ||--o{ "entity-rect:A" : has\n  A {\n    string x PK\n  }\n  "attr:A:x:row" {\n    int y\n  }',
  'class named as a generated part': 'classDiagram\n  class Foo {\n    +int x\n  }\n  class `class:Foo:box`\n  class `member:Foo:x`\n  Foo --> `class:Foo:box`',
  'requirement element named as a generated relation': 'requirementDiagram\n  element "relation-1" {\n    type: t\n  }\n  element B {\n    type: t\n  }\n  B - satisfies -> "relation-1"',
  'node named as the title': '---\ntitle: T\n---\nflowchart LR\n  diagram-title --> B',
  'class named as the title': '---\ntitle: T\n---\nclassDiagram\n  class `diagram-title`',
  'escaped tag in a Flowchart node': `flowchart LR\n  A["${ESCAPED_TAG}"] --> B`,
  'escaped tag in a Flowchart edge': `flowchart LR\n  A -->|"${ESCAPED_TAG}"| B`,
  'escaped tag in a Flowchart subgraph': `flowchart LR\n  subgraph G["${ESCAPED_TAG}"]\n    A\n  end`,
  'escaped tag in a Swimlane lane': `swimlane-beta LR\nsubgraph L1["${ESCAPED_TAG}"]\n  A["${ESCAPED_TAG}"]\nend`,
  'escaped tag in an Agentflow step': `agentflow-beta\n  A["${ESCAPED_TAG}"] --> B`,
  'escaped tag in a State': `stateDiagram-v2\n  A: ${ESCAPED_TAG}\n  A --> B`,
  'escaped tag in a Class': `classDiagram\n  class A["${ESCAPED_TAG}"]`,
  'escaped tag in a Sequence message': `sequenceDiagram\n  A->>B: ${ESCAPED_TAG}`,
  'escaped tag in an ER relationship': `erDiagram\n  A ||--o{ B : "${ESCAPED_TAG}"`,
  'escaped tag in a Kanban card': `kanban\n  c["${ESCAPED_TAG}"]\n    t["${ESCAPED_TAG}"]`,
  'escaped tag in an Architecture service': `architecture-beta\n  service A(server)["${ESCAPED_TAG}"]`,
  'escaped tag in a Treemap cell': `treemap-beta\n  "${ESCAPED_TAG}": 3`,
  'Markdown strikethrough in a Use Case actor': 'usecase-beta\nactor R("`~~s~~`")\nR --> U',
  'Architecture edge label beside an unlabelled parallel edge': 'architecture-beta\n  service a(server)[A]\n  service b(database)[B]\n  a:R --> L:b\n  a:B -[stores invoices]-> T:b',
}
test.each(Object.entries(UNREFUSED))('%s: the drawing of its layout, hidden paint included, is not refused, and names each part once', (_name, source) => {
  for (const style of [undefined, 'hand-drawn', 'publication-figure']) {
    const ids = [...renderMermaidSVG(source, { embedFontImport: false, ...(style ? { style } : {}) }).matchAll(/ data-id="([^"]*)"/g)].map(match => match[1]!)
    expect(ids.filter((id, at) => ids.indexOf(id) !== at), style).toEqual([])
  }
  expect(verifyMermaid(source).warnings.map(warning => warning.code)).not.toContain('INTERNAL_ERROR')
})

// A hover tooltip is shown only in an interactive state: it is not content.
test.each([
  ['pie', 'pie\n  "Dogs" : 3\n  "Cats" : 5'],
  ['xychart', 'xychart\n  x-axis [a, b]\n  bar [1, 2]\n  line [2, 1]'],
  ['quadrant', 'quadrantChart\n  Point A: [0.3, 0.6]'],
])('an interactive %s with its tooltips is not refused', (_name, source) => {
  for (const style of [undefined, 'hand-drawn']) expect(renderMermaidSVG(source, { embedFontImport: false, interactive: true, ...(style ? { style } : {}) })).toContain('-tip-text')
})

// A text transform changes case by a fold the listed and the drawn text share.
// Uppercasing ΐ and its seven kin (U+0390 03B0 1FD2 1FD3 1FD7 1FE2 1FE3
// 1FE7) spells a capital and combining accents that compose differently.
const FOLDED = 'İstanbul ẞtraße ϴeta Προΐσταμαι \u03b0\u1fd2\u1fd3\u1fd7\u1fe2\u1fe3\u1fe7'
test.each(['lowercase', 'uppercase'] as const)('text in %s is not refused', transform => {
  const style = { roles: Object.fromEntries(['node', 'edge', 'group', 'label'].map(role => [role, { textTransform: transform }])) }
  for (const source of [
    `flowchart LR\n  A["${FOLDED}"] -->|${FOLDED}| B\n  subgraph G["${FOLDED}"]\n    B\n  end`,
    `stateDiagram-v2\n  A: ${FOLDED}\n  A --> B: ${FOLDED}`,
    `classDiagram\n  class A["${FOLDED}"]`,
    `sequenceDiagram\n  participant A as ${FOLDED}\n  A->>B: hi`,
    `kanban\n  c[${FOLDED}]\n    t[${FOLDED}]`,
    `C4Context\n  Person(A, "${FOLDED}")`,
    `usecase-beta\nactor A("${FOLDED}")\nA --> B`,
  ]) expect(() => renderMermaidSVG(source, { embedFontImport: false, style } as never), source).not.toThrow()
  if (transform === 'uppercase') for (const look of ['status-dashboard', 'ops-schematic', 'architectural-plan', 'publication-figure']) {
    for (const source of [`flowchart LR\n  A["${FOLDED}"] --> B`, `stateDiagram-v2\n  A: ${FOLDED}`]) expect(() => renderMermaidSVG(source, { embedFontImport: false, style: look }), `${look} ${source}`).not.toThrow()
  }
})

describe('where the check reports', () => {
  const temp = useTempDirs('am-drawn-content-')
  // A fault on verify's projection path alone: the ordinary render, which
  // does not lower the Scene, still succeeds.
  test('verify reports a drawing its projection path refuses as INTERNAL_ERROR with its findings, and `am verify` exits 4', () => {
    const original = drawnContent.tallySceneContent
    const spy = spyOn(drawnContent, 'tallySceneContent').mockImplementation(parts => ({ ...original(parts), findings: () => ['relation A -> B is not drawn'] }))
    try {
      expect(verifyMermaid('flowchart LR\n  A --> B').warnings).toEqual([expect.objectContaining({ code: 'INTERNAL_ERROR', defaultRender: 'succeeds-unchecked', findings: ['relation A -> B is not drawn'] })])
      expect(captureCli(() => runCli(['verify', temp.file('input.mmd', 'flowchart LR\n  A --> B')])).code).toBe(4)
    } finally { spy.mockRestore() }
  })
  test('`am render --format layout` draws nothing, so it does not check a drawing', () => {
    const spy = spyOn(drawnContent, 'assertDrawnContent').mockImplementation(() => { throw new DrawnContentError(['relation A -> B is not drawn']) })
    try {
      const input = temp.file('input.mmd', 'flowchart LR\n  Layout --> Only')
      expect(captureCli(() => runCli(['render', input, '--format', 'layout'])).code).toBe(0)
      expect(captureCli(() => runCli(['render', input, '--format', 'svg'])).code).toBe(4)
    } finally { spy.mockRestore() }
  })
})
