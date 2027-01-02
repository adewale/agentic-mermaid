// Drawn content: a drawing shows each node, container, relation, arrowhead
// and label of its layout exactly once, with its text (src/scene/drawn-content.ts).
// Each wrong drawing below is refused where the drawing is produced: the
// Scene a layout lowers to, and the direct drawing written from the same
// producer. The sources hold paint the author hid (an invisible link,
// `stroke:none`, a relation without an arrowhead), which is drawn as listed.
import { describe, expect, test } from 'bun:test'
import '../index.ts'
import { renderFailureWarning } from '../agent/verify.ts'
import { verifyMermaid } from '../agent/index.ts'
import { renderMermaidSVG } from '../index.ts'
import { resolveRenderRequestForExecution, resolvedFamilyRenderContextOf, resolvedRenderExecutionPlanOf } from '../render-contract.ts'
import { positionResolvedFamily } from '../positioning.ts'
import { directDrawingOf, type DrawingFactory, type DrawingProducer } from '../scene/drawing.ts'
import { drawDirect } from '../scene/direct-drawing.ts'
import { assertDrawnContent, DrawnContentError, tallySceneContent, type DrawnContentList } from '../scene/drawn-content.ts'
import type { SceneNode } from '../scene/ir.ts'
import { positionedDrawnContent, retainedPositionedScene } from '../scene/positioned.ts'
import { withRequestLocalCaches } from '../shared/request-local.ts'

const SOURCES = {
  flowchart: 'flowchart LR\n  A[Start] -->|go| B{Check}\n  B --> C[Done]\n  B --- D[Retry]\n  C ~~~ D\n  linkStyle 1 stroke:none',
  state: 'stateDiagram-v2\n  [*] --> Draft\n  Draft --> Review : submit\n  Review --> [*]',
  class: 'classDiagram\n  Animal <|-- Duck\n  Animal <|-- Fish : evolves\n  Animal -- Zebra',
  sequence: 'sequenceDiagram\n  Alice->>John: Hello\n  John-->>Alice: Great\n  Alice-)John: See you\n  Alice->John: plain',
} as const
type Family = keyof typeof SOURCES
const MUTATIONS = ['blank', 'drop edge', 'drop arrowhead', 'swap labels', 'duplicate id'] as const
type Mutation = typeof MUTATIONS[number]

const RELATION_ROLES = new Set(['edge', 'relationship', 'message'])
const isRelation = (node: SceneNode): node is Extract<SceneNode, { kind: 'connector' }> =>
  node.kind === 'connector' && !!node.identity && RELATION_ROLES.has(node.identity.role) && node.identity.from !== undefined && node.lineStyle !== 'invisible'
function walk(parts: readonly SceneNode[], visit: (node: SceneNode) => void): void {
  for (const node of parts) { visit(node); if (node.kind === 'group') walk(node.children.map(child => child.node), visit) }
}
/** The parts with `change` applied to every node, depth first from the root. */
function rewrite(parts: readonly SceneNode[], change: (node: SceneNode) => SceneNode | undefined): SceneNode[] {
  return parts.flatMap((node): SceneNode[] => {
    const next = change(node)
    if (!next) return []
    if (next.kind !== 'group') return [next]
    return [{ ...next, children: next.children.flatMap(child => rewrite([child.node], change).map(each => ({ ...child, node: each }))) }]
  })
}

/** What each mutation changes, chosen from the layout's own content list. */
function targets(parts: readonly SceneNode[], list: DrawnContentList) {
  const relations: Extract<SceneNode, { kind: 'connector' }>[] = []
  const texts = new Map<string, Extract<SceneNode, { kind: 'text' }>>()
  let group: SceneNode | undefined
  const items = new Set(list.items.map(item => item.id))
  walk(parts, node => {
    if (isRelation(node) && items.has(node.identity!.from!) && items.has(node.identity!.to!)) relations.push(node)
    if (node.kind === 'text' && node.owner && !texts.has(node.owner.id)) texts.set(node.owner.id, node)
    if (!group && node.kind === 'group' && node.identity && items.has(node.identity.id)) group = node
  })
  const labelled = list.items.filter(item => item.text && texts.has(item.id))
  const pair = labelled.flatMap((a, at) => labelled.slice(at + 1).map(b => [a, b] as const)).find(([a, b]) => a.text !== b.text)!
  return { edge: relations[0]!, headed: relations.find(each => each.markers.end || each.markers.start)!, pair: [texts.get(pair[0].id)!, texts.get(pair[1].id)!] as const, group: group! }
}

function mutateScene(mutation: Mutation, parts: readonly SceneNode[], list: DrawnContentList): SceneNode[] {
  const { edge, headed, pair: [a, b], group } = targets(parts, list)
  switch (mutation) {
    case 'blank': return parts.filter(node => node.kind === 'document')
    case 'drop edge': return rewrite(parts, node => node === edge ? undefined : node)
    case 'drop arrowhead': return rewrite(parts, node => node === headed ? { ...headed, markers: { mid: headed.markers.mid } } : node)
    case 'swap labels': return rewrite(parts, node => node === a ? { ...a, text: b.text } : node === b ? { ...b, text: a.text } : node)
    case 'duplicate id': return [...parts.slice(0, -1), group, parts.at(-1)!]
  }
}

function positioned(source: string) {
  const request = resolveRenderRequestForExecution(source, { embedFontImport: false }, 'svg')
  const family = resolvedRenderExecutionPlanOf(request).family
  const layout = positionResolvedFamily(family.id, request)
  return { request, family, layout, list: positionedDrawnContent(request, layout)! }
}

describe('a Scene that does not draw its layout is refused', () => {
  for (const family of Object.keys(SOURCES) as Family[]) {
    test.each([...MUTATIONS])(`${family}: %s`, mutation => withRequestLocalCaches(() => {
      const { request, layout, list } = positioned(SOURCES[family])
      const scene = retainedPositionedScene(request, layout)
      // The unmutated Scene is the one lowering admitted.
      expect(() => assertDrawnContent(list, tallySceneContent(scene.parts))).not.toThrow()
      expect(() => assertDrawnContent(list, tallySceneContent(mutateScene(mutation, scene.parts, list)))).toThrow(DrawnContentError)
    }))
  }
})

describe('a direct drawing that does not draw its layout is refused', () => {
  // Class draws directly by default. Each mutation changes what its producer
  // hands the direct factory, or the document it returns.
  type Fragment = { kind: 'leaf'; node: SceneNode } | { kind: 'group'; identity?: { id: string } }
  function mutateDrawing(mutation: Mutation, scene: readonly SceneNode[], list: DrawnContentList): <T>(marks: DrawingFactory<T>) => { marks: DrawingFactory<T>; parts: (parts: T[]) => T[] } {
    const { edge, headed, pair: [a, b], group } = targets(scene, list)
    const id = (node: SceneNode | undefined) => node?.kind === 'group' ? node.identity?.id : undefined
    return <T,>(marks: DrawingFactory<T>) => {
      const fragments = (parts: readonly unknown[]) => parts as Fragment[]
      switch (mutation) {
        case 'blank': return { marks, parts: parts => fragments(parts).filter(part => part.kind === 'leaf' && part.node.kind === 'document') as unknown as T[] }
        case 'drop edge': return { marks, parts: parts => fragments(parts).filter(part => !(part.kind === 'leaf' && part.node.kind === 'connector' && part.node.id === edge.id)) as unknown as T[] }
        case 'drop arrowhead': return { marks: { ...marks, connector: fields => marks.connector(fields.id === headed.id || fields.owner?.id === headed.identity!.id ? { ...fields, markers: { mid: [] } } : fields) }, parts: parts => parts }
        case 'swap labels': return { marks: { ...marks, text: fields => marks.text(fields.id === a.id ? { ...fields, text: b.text } : fields.id === b.id ? { ...fields, text: a.text } : fields) }, parts: parts => parts }
        case 'duplicate id': return { marks, parts: parts => { const copy = fragments(parts).find(part => part.kind === 'group' && part.identity?.id === id(group))!; return [...parts.slice(0, -1), copy as unknown as T, parts.at(-1)!] } }
      }
    }
  }
  test.each([...MUTATIONS])('class: %s', mutation => withRequestLocalCaches(() => {
    const { request, family, layout, list } = positioned(SOURCES.class)
    const producer = directDrawingOf(family.lowerScene)!
    const context = { positioned: layout.positioned, colors: request.appearance.colors, resolved: resolvedFamilyRenderContextOf(request) }
    const draw = (chosen: DrawingProducer) => drawDirect(chosen, context, family.id, undefined, true, false, false, list)
    expect(() => draw(producer)).not.toThrow()
    const change = mutateDrawing(mutation, retainedPositionedScene(request, layout).parts, list)
    const mutated: DrawingProducer = (marks, drawn) => { const { marks: factory, parts } = change(marks); const document = producer(factory, drawn); return { ...document, parts: parts(document.parts) } }
    expect(() => draw(mutated)).toThrow(DrawnContentError)
  }))
})

// Beside the sources above: parts the family leaves undrawn by design, text a
// writer or a style changes, and authored ids that resemble generated ones.
const UNREFUSED = {
  ...SOURCES,
  'journey section without a title': 'journey\n  Only task: 3: Me',
  'treemap section without room for its title': '---\nconfig:\n  treemap:\n    nodeHeight: 4.2\n---\ntreemap\n"Branch"\n  "Inner"\n    "Budget": 1\n  "Empty": 0',
  'kanban id of a generated label': 'kanban\nTodo\n  t[First]\n  t:text-0[Fourth]',
  'gitGraph commit named as a branch': 'gitGraph\n commit id:"branch:main"\n commit',
  'sankey title, which its layout lists': '---\ntitle: Flows\n---\nsankey-beta\n  title,B,1',
  'wrapped soft hyphen and markup': 'flowchart LR\n  A["A label long enough that it <i>wraps</i> on to a second line, extra\u00adordinary"] --> B',
  'character XML cannot carry': 'stateDiagram-v2\n  s1: x\ud83d\ude00y\n  s1 --> s2: a\udfffb',
}
test.each(Object.entries(UNREFUSED))('%s: the drawing of its layout, hidden paint included, is not refused', (_family, source) => {
  expect(() => renderMermaidSVG(source)).not.toThrow()
  expect(() => renderMermaidSVG(source, { style: 'publication-figure' })).not.toThrow()
  expect(verifyMermaid(source).warnings.map(warning => warning.code)).not.toContain('DRAWN_CONTENT_MISMATCH')
})

test('verify reports a drawing that does not show its content as DRAWN_CONTENT_MISMATCH, naming each difference', () => {
  expect(renderFailureWarning(new DrawnContentError(['relation A -> B is not drawn']), () => 'fails'))
    .toMatchObject({ code: 'DRAWN_CONTENT_MISMATCH', findings: ['relation A -> B is not drawn'] })
})
