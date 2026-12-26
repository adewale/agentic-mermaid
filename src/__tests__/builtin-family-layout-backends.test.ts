import { describe, expect, test } from 'bun:test'
import { layoutMermaidWithReceipt, parseRegisteredMermaid, renderMermaidASCIIWithMeta } from '../agent/core.ts'
import { DefaultBackend, getFamily, verifyMermaid } from '../agent/index.ts'
import type { FamilyLayoutResult } from '../agent/families.ts'
import { renderMermaidSVGWithReceipt } from '../index.ts'
import { GraphLayoutNotRetainedError } from '../shared/retained-layout.ts'
import { effectiveFamilyLayoutContext } from '../layout/family-layout-context.ts'
import { resolvedFamilyRenderContextOf, resolveRenderRequestForExecution } from '../render-contract.ts'
import { withRenderStageObserver } from '../render-stages.ts'
import { countPolylineCrossings } from '../shared/edge-crossings.ts'
import { withCertificationAsked } from '../shared/certification-ask.ts'
import type { PositionedDiagram } from '../types.ts'
import type { PaintCertificationIssue } from '../scene/paint-certification.ts'

const forests = {
  usecase: 'usecase-beta\ndirection LR\nA("Root")\nB("Approve")\nC("Review")\nD("Archive")\nA --> B\nA --> C\nC --> D',
  agentflow: 'agentflow-beta LR\nA[Root] --> B[Approve]\nA --> C[Review]\nC --> D[Archive]',
}
for (const [family, input] of Object.entries(forests)) {
  test.each(['LR', 'RL', 'TB', 'BT'])(`${family} forest keeps readable typed contacts in %s using ELK`, direction => {
    const source = input.replace('LR', direction), stages: string[] = []
    // The certificate is read, so the render asks for it (plan decision 45).
    const rendered = withRenderStageObserver(sample => stages.push(sample.stage), () => withCertificationAsked('report', () => renderMermaidSVGWithReceipt(source, { style: 'github-dark' })))
    expect(stages).toContain('elk'); expect(stages).not.toContain('agentic')
    expect(rendered.receipt.layoutDecisions).toBeUndefined()
    expect(rendered.receipt.layoutCertification?.status).toBe('passed')
    const { layout } = layoutMermaidWithReceipt(source, { style: 'github-dark' })
    expect(layout.nodes.map(node => node.id).sort()).toEqual(['A', 'B', 'C', 'D'])
    expect(layout.edges.map(edge => [edge.from, edge.to])).toEqual([['A', 'B'], ['A', 'C'], ['C', 'D']])
    expect(countPolylineCrossings(layout.edges.map(edge => ({ points: edge.path.map(([x, y]) => ({ x, y })) })))).toBe(0)
    for (const edge of layout.edges) {
      const from = layout.nodes.find(node => node.id === edge.from)!, to = layout.nodes.find(node => node.id === edge.to)!
      expect(direction === 'LR' ? to.x > from.x : direction === 'RL' ? to.x < from.x : direction === 'TB' ? to.y > from.y : to.y < from.y).toBe(true)
      for (const [node, point] of [[from, edge.path[0]!], [to, edge.path.at(-1)!]] as const) {
        const [x, y] = point
        if (family === 'usecase') expect(((x - node.x - node.w / 2) / (node.w / 2)) ** 2 + ((y - node.y - node.h / 2) / (node.h / 2)) ** 2).toBeCloseTo(1, 5)
        else expect(Math.min(Math.abs(x - node.x), Math.abs(x - node.x - node.w), Math.abs(y - node.y), Math.abs(y - node.y - node.h))).toBeLessThan(0.02)
      }
      for (let i = 1; i < edge.path.length; i++) for (const node of layout.nodes) if (node.id !== edge.from && node.id !== edge.to) {
        const [ax, ay] = edge.path[i - 1]!, [bx, by] = edge.path[i]!
        const enters = ax === bx ? ax > node.x && ax < node.x + node.w && Math.max(ay, by) > node.y && Math.min(ay, by) < node.y + node.h : ay > node.y && ay < node.y + node.h && Math.max(ax, bx) > node.x && Math.min(ax, bx) < node.x + node.w
        expect(enters).toBe(false)
      }
    }
    for (const text of ['Root', 'Approve', 'Review', 'Archive']) expect(rendered.svg).toContain(text)
    const parsed = parseRegisteredMermaid(source)
    if (!parsed.ok) throw Error('Expected typed fixture')
    expect(renderMermaidSVGWithReceipt(parsed.value, { style: 'github-dark' }).svg).toBe(rendered.svg)
    const explicitStages: string[] = []
    const explicit = withRenderStageObserver(sample => explicitStages.push(sample.stage), () => renderMermaidSVGWithReceipt(source, { style: 'github-dark', graphLayout: {} }))
    expect(explicitStages).toContain('elk'); expect(explicitStages).not.toContain('agentic')
    expect(explicit.svg).toBe(rendered.svg)
  })
}

test.each([
  'usecase-beta', 'agentflow-beta TB',
])('empty built-in dialect scaffold preserves the explicit ELK result: %s', source => {
  const stages: string[] = [], result = withRenderStageObserver(sample => stages.push(sample.stage), () => renderMermaidSVGWithReceipt(source))
  expect(result.svg).toContain('<svg'); expect(stages).toContain('elk')
  expect(result.svg).toBe(renderMermaidSVGWithReceipt(source, { graphLayout: {} }).svg)
  expect(result.receipt.layoutDecisions).toBeUndefined()
  const { layout } = layoutMermaidWithReceipt(source)
  expect(layout.nodes).toHaveLength(0)
  expect(layout.edges).toHaveLength(0)
})

test.each([
  'agentflow-beta TB\nflow team[Team]\nA --> B\nend',
  'agentflow-beta TB\nA --> B\nB --> A',
  'agentflow-beta TB\nA --> B\nA --> B',
  'usecase-beta\nsystemBoundary S[System]\nA("Inside")\nend',
  'usecase-beta\nA("One")\nB("Two")\nA --> B\nB --> A',
])('compound and cyclic built-in dialects use ELK: %s', source => {
  const stages: string[] = []
  withRenderStageObserver(sample => stages.push(sample.stage), () => renderMermaidSVGWithReceipt(source))
  expect(stages).toContain('elk'); expect(stages).not.toContain('agentic')
})

// The drawing reads rows kept beside a view, so a view that no longer shows
// them is refused. Each family writes its view separately, and Class shares its
// member lists with those rows.
describe.each([
  ['swimlane', 'swimlane-beta LR\nsubgraph One[First **lane**]\nA[Alpha **bold**]\nend\nsubgraph Two[Second lane]\nB(Beta)\nend\nA -->|sent *it*| B\nstyle A fill:#0f0\nstyle One fill:#eee\nlinkStyle 0 stroke:#00f', ['nodes', 'edges', 'groups', 'title']],
  ['agentflow', 'agentflow-beta LR\nflow team[Team]\nA[Alpha **bold**] -->|sent *it*| B[Beta]\nend\nC@{ shape: task, label: "One <b>two</b>" }\nstyle A fill:#0f0\nlinkStyle 0 stroke:#00f', ['nodes', 'edges', 'groups', 'title']],
  ['flowchart', 'flowchart LR\naccTitle: Named\nsubgraph S[Group **one**]\nA[Alpha **bold**] -->|sent *it*| B(Beta)\nend\nB --> C{Choice}\nstyle A fill:#0f0\nstyle S fill:#eee\nlinkStyle 0 stroke:#00f', ['nodes', 'edges', 'groups', 'title']],
  ['state', 'stateDiagram-v2\nstate Outer {\n[*] --> A\nA --> B : go *now*\n}\nnote right of A : A **note**\nstyle A fill:#0f0', ['nodes', 'edges', 'groups', 'notes', 'title']],
  ['class', 'classDiagram\naccTitle: Named\nnamespace Zoo {\nclass Animal["An **animal**"] {\n+name: String\n+eat(food) bool\n}\n}\nAnimal "1" <|-- "0..*" Dog : is a\nnote for Dog "Loud"\nstyle Dog fill:#0f0', ['classes', 'relationships', 'notes', 'namespaces', 'title', 'accessibilityTitle']],
] as const)('a host draws the %s layout its published hook returned', (id, body, parts) => {
  type Fields = Record<string, unknown>
  const request = resolveRenderRequestForExecution(`---\ntitle: Title\n---\n${body}`, { embedFontImport: false }, 'svg')
  const layout = () => (getFamily(id)!.layout!(effectiveFamilyLayoutContext(request)) as FamilyLayoutResult<PositionedDiagram>).positioned
  const draw = (positioned: PositionedDiagram) => DefaultBackend.render(getFamily(id)!.lowerScene!({ positioned, colors: { bg: '#fff', fg: '#111' }, resolved: resolvedFamilyRenderContextOf(request) }), { seed: 0 })

  test('unchanged, on another canvas', () => {
    const view = layout(), wider = draw({ ...view, width: 1900 }), marks = (svg: string) => svg.slice(svg.indexOf('</style>')).replace(/id="class-\w+-title"/, '')
    expect(wider).toContain(`viewBox="0 0 1900 `)
    expect(marks(wider)).toBe(marks(draw(view)))
  })
  test('and no copy or part of one', () => {
    const view = layout()
    expect(() => draw(structuredClone(view))).toThrow(GraphLayoutNotRetainedError)
    for (const part of parts) {
      const value = (view as unknown as Fields)[part]
      expect(value, part).toBeDefined()
      expect(() => draw({ ...view, [part]: Array.isArray(value) ? [...value] : undefined }), part).toThrow(GraphLayoutNotRetainedError)
    }
  })
  // Test assertions freeze every value of an Agentflow, Flowchart or State view.
  const editable = id === 'swimlane' || id === 'class'
  if (editable) test('and none with a drawn value edited in place', () => {
    const paths: string[][] = []
    const visit = (value: unknown, path: string[]): void => {
      if (typeof value !== 'object' || value === null) return
      for (const [key, child] of Object.entries(value)) {
        if (!Object.isFrozen(value) && (typeof child !== 'object' || child === null)) paths.push([...path, key])
        visit(child, [...path, key])
      }
    }
    const drawn = layout() as unknown as Fields
    visit(Object.fromEntries(parts.map(part => [part, drawn[part]])), [])
    expect(paths.length).toBeGreaterThan(50)
    for (const path of paths) {
      const view = layout()
      const owner = path.slice(0, -1).reduce<Fields>((value, key) => value[key] as Fields, view as unknown as Fields), key = path.at(-1)!, was = owner[key]
      owner[key] = typeof was === 'number' ? was + 1 : typeof was === 'boolean' ? !was : `${was}x`
      expect(() => draw(view), path.join('.')).toThrow(GraphLayoutNotRetainedError)
    }
  })
  // Each value reads as it was the first time and edited after that, so no
  // comparison can notice; the drawing must not read the host's objects.
  if (editable) test('and never an edit that hides from the comparison', () => {
    const hide = (value: Fields): Fields => {
      for (const [key, child] of Object.entries(value)) if (typeof child === 'object' && child !== null && !Object.isFrozen(child)) value[key] = hide(child as Fields)
      const read = new Set<PropertyKey>()
      return new Proxy(value, { get(target, key) {
        const own = Reflect.get(target, key)
        if (typeof own === 'string' && read.has(key)) return 'EDITED'
        read.add(key)
        return own
      } })
    }
    const view = layout() as unknown as Fields
    for (const part of parts) if (typeof view[part] === 'object') for (const [key, child] of Object.entries(view[part] as Fields)) if (typeof child === 'object' && child !== null && !Object.isFrozen(child)) (view[part] as Fields)[key] = hide(child as Fields)
    expect(draw(view as unknown as PositionedDiagram)).not.toContain('EDITED')
  })
})

// `node-shape:A` is an authored node or edge here, and also the id made for
// A's outline; `group-rect:S` is likewise the id made for S's rectangle.
test.each([
  ['swimlane-beta LR\nsubgraph L[Lane]\nnode-shape:A --> A\nend', 'node-shape:A(part)'],
  ['agentflow-beta LR\nnode-shape:A --> A', 'node-shape:A(part)'],
  ['flowchart LR\nnode-shape:A --> A', 'node-shape:A(part)'],
  ['flowchart LR\nA node-shape:A@--> B', 'node-shape:A(part)'],
  ['flowchart LR\nsubgraph S\ngroup-rect:S --> B\nend', 'group-rect:S(part)'],
])('a part whose made id an author took has one name in every drawing and in verify: %s', (body, part) => {
  for (const options of [{}, { layoutSafety: 'strict' }, { style: 'hand-drawn' }] as const) {
    const ids = [...renderMermaidSVGWithReceipt(body, options).svg.matchAll(/ data-id="([^"]*)"/g)].map(match => match[1]!)
    expect(ids, JSON.stringify(options)).toContain(part)
    expect(new Set(ids).size, JSON.stringify(options)).toBe(ids.length)
  }
  if (!body.includes('node-shape:A --> A')) return
  // A's thick outline covers the arrowhead of the edge that reaches it.
  const covered = verifyMermaid(`${body}\nstyle A stroke-width:300px`).warnings.flatMap(warning => warning.code === 'LAYOUT_UNCERTIFIED' && warning.violation === 'MARKER_OCCLUDED' ? [warning.targets] : [])
  expect(covered).toEqual([['edge:node-shape:A->A#0', 'node-shape:A(part)']])
})

// The certificate proves the SVG it is issued with, so it names an edge as
// that SVG does: by the author's id when there is one. B's thick outline covers
// each arrowhead that reaches it.
test.each<{ body: string; authored: string[]; written: string[] }>([
  { body: 'A e1@--> B', authored: ['e1'], written: ['e1'] },
  { body: 'A --> B', authored: [], written: ['edge:A->B#0'] },
  { body: 'A --> B\nA e2@--> B', authored: ['e2'], written: ['edge:A->B#0', 'e2'] },
  { body: 'A e1@--> B\nA e2@--> B', authored: ['e1', 'e2'], written: ['e1', 'e2'] },
  // Authored ids spelled like the ids made for parts and for other edges.
  { body: 'A node-shape:A@--> B', authored: ['node-shape:A'], written: ['node-shape:A'] },
  { body: 'A --> B\nA edge:A@--> B', authored: ['edge:A'], written: ['edge:A->B#0', 'edge:A'] },
])('the certificate and verify name a covered edge as every drawing does: $body', ({ body, authored, written }) => {
  const source = `flowchart LR\n${body}\nstyle B stroke-width:300px`
  // A hand-drawn arrowhead's ink is not proved covered, only overlapped.
  for (const [options, code] of [[{}, 'MARKER_OCCLUDED'], [{ style: 'hand-drawn' }, 'POTENTIAL_OCCLUSION']] as const) {
    const { svg, receipt } = withCertificationAsked('report', () => renderMermaidSVGWithReceipt(source, options))
    const edges = [...svg.matchAll(/ data-id="([^"]*)" data-role="edge"/g)].map(match => match[1]!.replaceAll('&gt;', '>'))
    expect(edges).toEqual(written)
    const issues = receipt.layoutCertification!.issues as readonly PaintCertificationIssue[]
    const marked = issues.filter(issue => issue.code === code && issue.by === 'node-shape:B' && !issue.id!.startsWith('node-label:') && !issue.id!.endsWith('(part)'))
    expect(marked.map(issue => [issue.id, issue.by])).toEqual(written.map(id => [id, 'node-shape:B']))
  }
  const covered = verifyMermaid(source).warnings.flatMap(warning => warning.code === 'LAYOUT_UNCERTIFIED' && warning.violation === 'MARKER_OCCLUDED' ? warning.targets ?? [] : [])
  expect(covered).toEqual([...written, 'node-shape:B'].sort())
  // An authored id is the edge's name in the layout and in ASCII too.
  const parsed = parseRegisteredMermaid(source)
  if (!parsed.ok) throw new Error('unparsed')
  expect(layoutMermaidWithReceipt(parsed.value).layout.edges.map(edge => edge.id).filter(id => authored.includes(id!))).toEqual(authored)
  expect(renderMermaidASCIIWithMeta(source).regions.filter(region => region.kind === 'edge' && authored.includes(region.id)).map(region => region.id)).toEqual(authored)
})
