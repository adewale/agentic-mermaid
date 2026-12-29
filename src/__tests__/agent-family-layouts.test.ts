// ============================================================================
// QUAL-1 — perceptual-quality metrics must see EVERY renderable diagram family.
//
// Before this work, class/er/journey/architecture/xychart/pie/quadrant fell
// through to emptyRenderedLayout in layoutMermaid, so measureQuality reported
// nodeCount 0 — the metrics were blind to them. These tests pin the adapters:
//   - red-green per family: nodeCount > 0, finite bounds, whitespaceBalance ∈ (0,1]
//   - property/table: every node on-canvas (0 ≤ x,y; x+w ≤ bounds.w + ε)
//   - determinism: layoutMermaid twice → deep-equal
//   - opaque layout failures are explicit; renderable opaque bodies stay usable
// ============================================================================

import { describe, expect, it, spyOn } from 'bun:test'
import type { RenderedLayout } from '../agent/index.ts'
import { layoutCertificateProof, layoutMermaid, layoutMermaidWithReceipt, measureQuality, parseRegisteredMermaid as parseMermaid, renderMermaidASCIIWithReceipt, renderMermaidSVGWithReceipt, verifyMermaid } from '../agent/index.ts'
import { BUILTIN_FAMILY_METADATA } from '../agent/families.ts'
import { withPerformanceObserver } from '../performance-observations.ts'
import { withCertificationAsked } from '../shared/certification-ask.ts'
import * as assertions from '../scene/assertions.ts'
import type { RenderOptions } from '../types.ts'

const EPS = 1

describe('rounded chart projection boundaries', () => {
  it.each([
    ['gantt', 'gantt\n  dateFormat YYYY-MM-DD\n  section Delivery\n  Begin :a, 2024-01-01, 1d\n  Finish :b, 2024-01-12, 5d', ['a', 'b']],
    ['xychart', 'xychart\n  x-axis 0 --> 1\n  line [1, 2]', ['line#0:pt#0', 'line#0:pt#1']],
  ] as const)('%s retains contained geometry at fractional and canvas boundaries', (_family, source, nodeIds) => {
    const { layout } = layoutMermaidWithReceipt(source)
    expect(layout.nodes.map(node => node.id)).toEqual([...nodeIds])
    expect(layout.groups).toHaveLength(1)
    for (const node of layout.nodes) {
      expect(node.x).toBeGreaterThanOrEqual(0)
      expect(node.y).toBeGreaterThanOrEqual(0)
      expect(node.x + node.w).toBeLessThanOrEqual(layout.bounds.w)
      expect(node.y + node.h).toBeLessThanOrEqual(layout.bounds.h)
    }
    for (const group of layout.groups)
      for (const id of group.members) {
        const node = layout.nodes.find(value => value.id === id)!
        expect(node.x + node.w).toBeLessThanOrEqual(group.x + group.w)
      }
  })
})

const SOURCES: Record<string, string> = {
  class: 'classDiagram\n  Animal <|-- Dog\n  Animal <|-- Cat\n  Animal : +String name\n  Animal : +eat()\n  class Dog {\n    +bark()\n  }\n  class Cat {\n    +meow()\n  }',
  er: 'erDiagram\n  CUSTOMER ||--o{ ORDER : places\n  ORDER ||--|{ LINE_ITEM : contains\n  CUSTOMER {\n    string name\n    string email\n  }',
  sequence: 'sequenceDiagram\n  participant A as Alice\n  participant B as Bob\n  A->>B: Hello\n  B-->>A: Hi',
  timeline: 'timeline\n  title Releases\n  section Alpha\n    2024 Q1 : Prototype : Test\n  section Beta\n    2024 Q2 : Launch',
  journey: 'journey\n  title My day\n  section Work\n    Make tea: 5: Me\n    Do work: 1: Me, Cat\n  section Home\n    Sit down: 5: Me',
  architecture: 'architecture-beta\n  group api(cloud)[API]\n  service db(database)[DB] in api\n  service server(server)[Server] in api\n  db:L -- R:server',
  xychart: 'xychart-beta\n  title "Sales"\n  x-axis [jan, feb, mar]\n  y-axis "Revenue" 0 --> 100\n  bar [30, 60, 90]\n  line [10, 50, 80]',
  pie: 'pie showData\n  title Pets\n  "Dogs" : 40\n  "Cats" : 35\n  "Birds" : 25',
  quadrant: 'quadrantChart\n  title Reach\n  x-axis Low --> High\n  y-axis Bad --> Good\n  quadrant-1 A\n  quadrant-2 B\n  quadrant-3 C\n  quadrant-4 D\n  Point One: [0.3, 0.6]\n  Point Two: [0.8, 0.2]',
  gantt: 'gantt\n  dateFormat YYYY-MM-DD\n  section Build\n    Core :core, 2024-01-01, 2d\n    Docs :docs, after core, 1d',
  mindmap: 'mindmap\n  root((Plan))\n    Build\n    Ship',
  gitgraph: 'gitGraph LR\n  commit id:"start"\n  branch feature\n  checkout feature\n  commit id:"work"',
}

function layoutOf(src: string): RenderedLayout {
  const p = parseMermaid(src)
  if (!p.ok) throw new Error(`parse failed: ${JSON.stringify(p.error)}`)
  return layoutMermaid(p.value)
}

// ---- red-green: metrics see every family -----------------------------------

describe('QUAL-1 adapters: every renderable family is measured', () => {
  for (const [family, src] of Object.entries(SOURCES)) {
    it(`${family}: measureQuality reports real geometry`, () => {
      const layout = layoutOf(src)
      const m = measureQuality(layout)

      // 1. nodes exist — the whole point: metrics are no longer blind here.
      expect(m.nodeCount).toBeGreaterThan(0)
      // 2. bounds are finite and positive (a real canvas, not the 0×0 empty layout).
      expect(Number.isFinite(layout.bounds.w)).toBe(true)
      expect(Number.isFinite(layout.bounds.h)).toBe(true)
      expect(layout.bounds.w).toBeGreaterThan(0)
      expect(layout.bounds.h).toBeGreaterThan(0)
      // 3. whitespaceBalance is a real ratio in (0, 1] — node area is present.
      expect(m.whitespaceBalance).toBeGreaterThan(0)
      expect(m.whitespaceBalance).toBeLessThanOrEqual(1)
      expect(m.labelMeasurement.unmeasuredNodes).toBe(0)
      expect(m.labelMeasurement.unmeasuredEdges).toBe(0)
      // 4. layout kind round-trips the family (not the flowchart fallback).
      expect(layout.kind).toBe(family as RenderedLayout['kind'])
    })
  }
})

// ---- property/table: nodes on-canvas ---------------------------------------

describe('QUAL-1 adapters: all nodes lie within bounds', () => {
  for (const [family, src] of Object.entries(SOURCES)) {
    it(`${family}: 0 ≤ x,y and x+w ≤ bounds.w, y+h ≤ bounds.h`, () => {
      const layout = layoutOf(src)
      expect(layout.nodes.length).toBeGreaterThan(0)
      for (const n of layout.nodes) {
        expect(Number.isFinite(n.x) && Number.isFinite(n.y) && Number.isFinite(n.w) && Number.isFinite(n.h)).toBe(true)
        expect(n.x).toBeGreaterThanOrEqual(0)
        expect(n.y).toBeGreaterThanOrEqual(0)
        expect(n.x + n.w).toBeLessThanOrEqual(layout.bounds.w + EPS)
        expect(n.y + n.h).toBeLessThanOrEqual(layout.bounds.h + EPS)
      }
      // edges (where present) must reference declared nodes / have finite paths.
      for (const e of layout.edges) {
        for (const [px, py] of e.path) {
          expect(Number.isFinite(px) && Number.isFinite(py)).toBe(true)
        }
      }
    })
  }
})

// ---- determinism -----------------------------------------------------------

describe('QUAL-1 adapters: layoutMermaid is deterministic', () => {
  for (const [family, src] of Object.entries(SOURCES)) {
    it(`${family}: two layouts are deep-equal`, () => {
      const a = layoutOf(src)
      const b = layoutOf(src)
      expect(a).toEqual(b)
    })
  }
})

// ---- structured body layout ------------------------------------------------

describe('QUAL-1 adapters: structured bodies do not reparse canonicalSource', () => {
  const STRUCTURED = [
    {
      kind: 'xychart',
      expectedNodes: [{id: 'bar#0:pt#0'}, {id: 'bar#0:pt#1'}, {id: 'bar#0:pt#2'}],
      source: 'xychart-beta\n  title Sales\n  x-axis [jan, feb, mar]\n  y-axis Revenue 0 --> 100\n  bar [30, 60, 90]',
      broken: 'xychart-beta\n  this would not produce chart nodes',
    },
    {
      kind: 'pie',
      expectedNodes: [{id: 'slice#0:Dogs'}, {id: 'slice#1:Cats'}, {id: 'slice#2:Birds'}],
      source: SOURCES.pie!,
      broken: 'pie\n  this is not a slice',
    },
    {
      kind: 'quadrant',
      expectedNodes: [{label: 'Point One'}, {label: 'Point Two'}],
      source: SOURCES.quadrant!,
      broken: 'quadrantChart\n  Broken: [2, 3]',
    },
    {
      kind: 'gantt',
      expectedNodes: [{id: 'core', label: 'Core'}, {id: 'docs', label: 'Docs'}],
      source: 'gantt\n  section Build\n    Core :core, 2024-01-01, 2d\n    Docs :docs, after core, 1d',
      broken: 'gantt\n  Bad line without task metadata',
    },
    {
      kind: 'mindmap',
      expectedNodes: [{label: 'Plan'}, {label: 'Build'}, {label: 'Ship'}],
      source: SOURCES.mindmap!,
      broken: 'mindmap\n  broken((different))',
    },
    {
      kind: 'gitgraph',
      expectedNodes: [{id: 'start'}, {id: 'work'}],
      source: SOURCES.gitgraph!,
      broken: 'gitGraph\n  commit id:"different"',
    },
  ] as const

  for (const { kind, source, broken, expectedNodes } of STRUCTURED) {
    it(`${kind}: parsed body is enough to produce real geometry`, () => {
      const p = parseMermaid(source)
      expect(p.ok).toBe(true)
      if (!p.ok) return
      expect(p.value.body.kind).toBe(kind)
      const corrupted = { ...p.value, canonicalSource: broken }
      const layout = layoutMermaid(corrupted)
      expect(layout.kind).toBe(kind)
      expect(layout.nodes).toHaveLength(expectedNodes.length)
      expect(layout.nodes).toEqual(expect.arrayContaining(expectedNodes.map(node => expect.objectContaining(node))))
      expect(layout.bounds.w).toBeGreaterThan(0)
      expect(layout.bounds.h).toBeGreaterThan(0)
    })
  }
})

describe('ParsedDiagram render source authority', () => {
  it('flowchart layout, SVG, and terminal receipts all retain canonical authored order', () => {
    const parsed = parseMermaid('flowchart LR\n  A --> B')
    expect(parsed.ok && parsed.value.body.kind).toBe('flowchart')
    if (!parsed.ok || parsed.value.body.kind !== 'flowchart') return
    const staleBody = structuredClone(parsed.value)
    if (staleBody.body.kind !== 'flowchart') return
    staleBody.body.graph.direction = 'RL'

    const layout = layoutMermaidWithReceipt(staleBody)
    const svg = renderMermaidSVGWithReceipt(staleBody)
    const terminal = renderMermaidASCIIWithReceipt(staleBody, { colorMode: 'none' })
    expect(new Set([layout.receipt.sharedRequestDigest, svg.receipt.sharedRequestDigest, terminal.receipt.sharedRequestDigest]).size).toBe(1)
    // The digest covers the source text only; the geometry proves the stale RL
    // body was not rendered: every surface keeps the authored LR order.
    const layoutX = (id: string) => layout.layout.nodes.find(node => node.id === id)!.x
    const svgX = (id: string) => Number(svg.svg.match(new RegExp(`<g class="node" data-id="${id}"[\\s\\S]*?<rect[^>]* x="([\\d.]+)"`))![1])
    const labelRow = terminal.text.split('\n').find(row => row.includes(' A ') && row.includes(' B '))!
    expect({ layout: layoutX('A') < layoutX('B'), svg: svgX('A') < svgX('B'), terminal: labelRow.indexOf(' A ') < labelRow.indexOf(' B ') }).toEqual({ layout: true, svg: true, terminal: true })
  })
})

// ---- verify.layout is now truthful -----------------------------------------

describe('QUAL-1: verify.layout carries real geometry', () => {
  for (const [family, src] of Object.entries(SOURCES)) {
    it(`${family}: verifyMermaid(...).layout has nodes`, () => {
      const v = verifyMermaid(src)
      expect(v.layout.kind).toBe(family as RenderedLayout['kind'])
      expect(v.layout.nodes.length).toBeGreaterThan(0)
    })
  }
})

// ---- family route certificates --------------------------------------------

describe('non-graph adapters: debug certificates stay family-specific (#26/#38)', () => {
  it('architecture emits endpoint-side certificates only in debug layout', () => {
    const p = parseMermaid(SOURCES.architecture!)
    expect(p.ok).toBe(true)
    if (!p.ok) return
    const layout = layoutMermaid(p.value, { debug: true })
    expect(layout.edges.length).toBeGreaterThan(0)
    expect(layout.edges.every(e => e.route?.routeClass === 'family-layout' && 'family' in e.route && e.route.family === 'architecture' && e.route.invariant === 'side-anchored')).toBe(true)
    expect(layout.edges.every(e => e.route && 'family' in e.route && e.route.family === 'architecture' && e.route.placement === 'satisfied' && e.route.sourceFacesTarget && e.route.targetFacesSource && e.route.obstacleFree)).toBe(true)
    expect(layout.edges.every(e => e.route && layoutCertificateProof(e.route) === 'edge-route')).toBe(true)
    const plain = layoutMermaid(p.value)
    expect(plain.edges.every(e => e.route === undefined)).toBe(true)
  })

  it('architecture certificates distinguish a legal side conflict from a broken route', () => {
    const p = parseMermaid('architecture-beta\n  service a(server)[A]\n  service b(server)[B]\n  a:R --> R:b')
    expect(p.ok).toBe(true)
    if (!p.ok) return
    const route = layoutMermaid(p.value, { debug: true }).edges[0]!.route
    expect(route && 'family' in route && route.family === 'architecture' ? route : undefined).toMatchObject({
      invariant: 'side-anchored',
      placement: 'conflicted',
      sourceFacesTarget: true,
      targetFacesSource: false,
      sourceAnchored: true,
      targetAnchored: true,
      orthogonal: true,
      obstacleFree: true,
    })
  })

  it('sequence emits lifeline-message certificates only in debug layout', () => {
    const p = parseMermaid(SOURCES.sequence!)
    expect(p.ok).toBe(true)
    if (!p.ok) return
    const layout = layoutMermaid(p.value, { debug: true })
    expect(layout.edges.length).toBeGreaterThan(0)
    expect(layout.edges.every(e => e.route?.routeClass === 'family-layout' && 'family' in e.route && e.route.family === 'sequence' && e.route.invariant === 'lifeline-message')).toBe(true)
    expect(layout.edges.every(e => e.route && layoutCertificateProof(e.route) === 'edge-route')).toBe(true)
    expect(layoutMermaid(p.value).edges.every(e => e.route === undefined)).toBe(true)
  })

  it('sequence debug label anchors match rendered message text anchors', () => {
    const p = parseMermaid('sequenceDiagram\n  participant A\n  participant B\n  A->>B: hello')
    expect(p.ok).toBe(true)
    if (!p.ok) return
    const layout = layoutMermaid(p.value, { debug: true })
    const edge = layout.edges[0]!
    // Oracle: the x/y of the <text> element the SVG renderer draws for the message.
    const text = renderMermaidSVGWithReceipt(p.value).svg.match(/<text x="([\d.]+)" y="([\d.]+)"[^>]*>hello<\/text>/)
    expect(text).not.toBeNull()
    expect({ text: edge.label?.text, x: Number(edge.label?.x), y: Number(edge.label?.y) }).toEqual({ text: 'hello', x: Number(text![1]), y: Number(text![2]) })
  })

  it('sequence self-message debug certificate uses the rendered loop geometry', () => {
    const p = parseMermaid('sequenceDiagram\n  participant A\n  A->>A: self')
    expect(p.ok).toBe(true)
    if (!p.ok) return
    const layout = layoutMermaid(p.value, { debug: true })
    expect(layout.edges).toHaveLength(1)
    const edge = layout.edges[0]!
    expect(edge.path).toHaveLength(4)
    expect(edge.route).toEqual(
      expect.objectContaining({
        routeClass: 'family-layout',
        family: 'sequence',
        invariant: 'self-message',
        bendCount: 2,
        selfMessage: true,
        horizontal: false,
      }),
    )
  })

  it('sequence opaque block content feeds real rendered-layout geometry', () => {
    const p = parseMermaid('sequenceDiagram\n  participant A\n  participant B\n  loop retry\n    A->>B: ping\n  end\n  Note right of B: cached')
    expect(p.ok).toBe(true)
    if (!p.ok) return
    const layout = layoutMermaid(p.value, { debug: true })
    expect(layout.edges.length).toBeGreaterThan(0)
    expect(layout.groups.some(g => g.id.startsWith('block#'))).toBe(true)
    expect(layout.nodes.some(n => n.id.startsWith('note#') && n.label === 'cached')).toBe(true)
  })

  it('timeline and chart families emit layout certificates only in debug layout', () => {
    for (const kind of ['timeline', 'xychart', 'pie', 'quadrant', 'gantt'] as const) {
      const p = parseMermaid(SOURCES[kind]!)
      expect(p.ok).toBe(true)
      if (!p.ok) continue
      const layout = layoutMermaid(p.value, { debug: true })
      expect(layout.nodes.length).toBeGreaterThan(0)
      expect(layout.certificates?.length).toBe(layout.nodes.length)
      expect(layout.certificates?.every(c => c.routeClass === 'family-layout' && 'family' in c && c.family === kind)).toBe(true)
      expect(layout.certificates?.every(c => layoutCertificateProof(c) === 'region-containment')).toBe(true)
      expect(layout.certificates?.every(c => 'bounds' in c && 'center' in c && 'containment' in c)).toBe(true)
      if (kind === 'xychart') expect(layout.certificates?.every(c => 'containment' in c && c.containment === 'center')).toBe(true)
      const plain = layoutMermaid(p.value)
      expect(plain.certificates).toBeUndefined()
    }
  })

  it('class and ER emit orthogonal box-boundary certificates only in debug layout', () => {
    for (const kind of ['class', 'er'] as const) {
      const p = parseMermaid(SOURCES[kind]!)
      expect(p.ok).toBe(true)
      if (!p.ok) continue
      const layout = layoutMermaid(p.value, { debug: true })
      expect(layout.edges.length).toBeGreaterThan(0)
      expect(layout.edges.every(e => e.route?.routeClass === 'family-layout' && 'family' in e.route && e.route.family === kind && e.route.invariant === 'orthogonal-box')).toBe(true)
      expect(layout.edges.every(e => e.route && layoutCertificateProof(e.route) === 'edge-route')).toBe(true)
      const plain = layoutMermaid(p.value)
      expect(plain.edges.every(e => e.route === undefined)).toBe(true)
    }
  })
})

// ---- opaque family layout outcomes stay explicit ---------------------------

describe('QUAL-1: opaque family layout outcomes stay explicit', () => {
  it('an invalid opaque body throws from layout and fails verify instead of succeeding with 0x0 geometry', () => {
    const parsed = parseMermaid('pie\n  "Dogs" : 40\n  total unmodeled junk line')
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(() => layoutMermaid(parsed.value)).toThrow(/Unrecognized pie chart line/)
    const verified = verifyMermaid(parsed.value)
    expect(verified.ok).toBe(false)
    expect(verified.warnings).toContainEqual(
      expect.objectContaining({
        code: 'RENDER_FAILED',
        reason: expect.stringMatching(/pie.*layout hook failed.*Unrecognized pie chart line/i),
      }),
    )
  })

  const RENDERABLE_OPAQUE = [
    // quadrant header only (no points) → opaque; layout still must not throw.
    'quadrantChart\n  x-axis Low --> High',
    // class with a note keyword (unmodeled) → opaque body that still lays out.
    'classDiagram\n  Animal <|-- Dog\n  note "freestanding"',
  ]
  for (const src of RENDERABLE_OPAQUE) {
    it(`does not throw: ${src.split('\n')[0]}…`, () => {
      const p = parseMermaid(src)
      expect(p.ok).toBe(true)
      if (!p.ok) return
      // layoutMermaid must produce a layout (possibly empty) with truthful kind.
      let layout: RenderedLayout | undefined
      expect(() => {
        layout = layoutMermaid(p.value)
      }).not.toThrow()
      expect(layout!.kind).toBe(p.value.kind)
      expect(Number.isFinite(layout!.bounds.w)).toBe(true)
      // verify must also survive.
      expect(() => verifyMermaid(p.value)).not.toThrow()
    })
  }
})

// Review R26-3: a layout returned without an ask keeps no drawing for its
// certificate. Reading the certificate later draws the kept layout again,
// asking, where the layout was drawn directly within the byte bound (plan
// decision 98), and otherwise lays the request out again, as under the Scene
// assertions the test preload turns on; either reports the certificate an
// up-front ask reports, whatever the caller wrote on the layout meanwhile
// (review R28-2).
describe('a late read of a layout certificate', () => {
  it.each(['flowchart', 'state', 'er', 'block', 'class', 'sequence'])('%s lays out again and equals an up-front ask', id => {
    const source = BUILTIN_FAMILY_METADATA.find(family => family.id === id)!.example!
    const asked = JSON.stringify(withCertificationAsked('report', () => layoutMermaidWithReceipt(source)).receipt.layoutCertification)
    const work = { checked: 0, drawnAgain: 0 }
    // The layout's drawing caches, observed until the first read: an unasked
    // layout draws for validation without keeping or looking up a drawing
    // (review R28-3).
    const caches: string[] = []
    let reading = false
    const read = withPerformanceObserver(event => {
      if (event.kind === 'work' && event.owner === 'paint-certification') work.checked += event.units
      if (event.kind === 'work' && event.owner === 'certificate-rerender') work.drawnAgain += event.units
      if (!reading && event.kind === 'cache' && (event.owner === 'direct-drawing' || event.owner === 'positioned-scene')) caches.push(`${event.owner} ${event.outcome}`)
    }, () => {
      const unread = layoutMermaidWithReceipt(source)
      reading = true
      // A value the caller writes on the returned layout before the first
      // read is not the receipt's certificate (review R28-2).
      Object.assign(unread.layout, { paintCertification: { status: 'passed', issues: [] } })
      const before = { ...work }
      return { before, certificate: JSON.stringify(unread.receipt.layoutCertification) }
    })
    expect({ before: read.before, ...work, caches, certificate: read.certificate }).toEqual({ before: { checked: 0, drawnAgain: 0 }, checked: 1, drawnAgain: 1, caches: [], certificate: asked })
  })

  // A render that did not ask keeps what its late read certifies from; the
  // layout JSON and options are the caller's, who may edit them before the
  // read (review R72-5). Scene assertions off, as the package runs: under
  // them the read lays the source out again.
  // A label box past its frame fails a check that reads it.
  const over = { x: -1e3, y: -1e3, w: 2e3, h: 2e3 }, far = { x: 1e6, y: 1e6, w: 0, h: 0 }
  const edits: Record<string, (layout: RenderedLayout, options: Record<string, any>) => void> = {
    'nodes spliced': layout => { layout.nodes.splice(0) },
    'a node popped': layout => { layout.nodes.pop() },
    'null pushed on nodes': layout => { layout.nodes.push(null as never) },
    'nodes grown': layout => { layout.nodes.length = 300 },
    'node fields': layout => { for (const node of layout.nodes) Object.assign(node, { id: `edited ${node.id}`, label: 'edited', labelVisibility: 'hidden', x: 1e6, w: 0 }) },
    'node label bounds': layout => { for (const node of layout.nodes) if (node.labelBounds) Object.assign(node.labelBounds, over) },
    'node label frames': layout => { for (const node of layout.nodes) if (node.labelContainer) Object.assign(node.labelContainer, { w: 1, h: 1 }) },
    'edges spliced': layout => { layout.edges.splice(0) },
    'null pushed on edges': layout => { layout.edges.push(null as never) },
    'edge fields': layout => { for (const edge of layout.edges) Object.assign(edge, { id: 'edited', from: 'edited', visibility: 'hidden' }) },
    'edge points': layout => { for (const edge of layout.edges) { for (const point of edge.path) Object.assign(point, [1e6, 1e6]); edge.path.pop() } },
    'edge labels': layout => { for (const edge of layout.edges) if (edge.label) { edge.label.text = 'edited'; if (edge.label.bounds) Object.assign(edge.label.bounds, over) } },
    'groups spliced': layout => { layout.groups.splice(0) },
    'group fields': layout => { for (const group of layout.groups) { Object.assign(group, far); group.members.splice(0) } },
    'labels spliced': layout => { layout.labels?.splice(0) },
    'label fields': layout => { for (const label of layout.labels ?? []) Object.assign(label, { id: 'edited', visibility: 'hidden' }) },
    'label bounds': layout => { for (const label of layout.labels ?? []) if (label.bounds) Object.assign(label.bounds, over) },
    'options': (_layout, options) => { options.padding = 400; options.graphLayout.viewport.width = 10; options.mermaidConfig.themeVariables.primaryColor = '#00ff00' },
  }
  const certificate = (read: () => unknown): string => { try { return JSON.stringify(read()) } catch (error) { return String(error) } }
  const options = (): RenderOptions & Record<string, any> => ({ padding: 20, graphLayout: { viewport: { width: 800, height: 600 } }, mermaidConfig: { themeVariables: { primaryColor: '#ff0000' } } })
  it.each([
    ['flowchart', 'flowchart LR\nsubgraph g\nA[Hello]-->|yes|B\nend\nB-->C'],
    ...['state', 'er', 'requirement'].map(id => [id, BUILTIN_FAMILY_METADATA.find(family => family.id === id)!.example!]),
  ])('%s certifies from what it kept, whatever the caller edits first', (_id, source) => {
    const switched = spyOn(assertions, 'sceneAssertionsSwitch').mockImplementation(() => false)
    try {
      const asked = {
        layout: JSON.stringify(layoutMermaidWithReceipt(`${source}\n%% asked`, { ...options(), certify: true }).receipt.layoutCertification),
        svg: JSON.stringify(renderMermaidSVGWithReceipt(`${source}\n%% asked`, { ...options(), certify: true }).receipt.layoutCertification),
      }
      const read: Record<string, { layout: string, svg: string }> = {}
      for (const [name, edit] of Object.entries(edits)) {
        const layoutOptions = options(), svgOptions = options()
        const unread = layoutMermaidWithReceipt(`${source}\n%% ${name}`, layoutOptions)
        const rendered = renderMermaidSVGWithReceipt(`${source}\n%% ${name}`, svgOptions)
        edit(unread.layout, layoutOptions)
        edit(structuredClone(unread.layout), svgOptions)
        read[name] = { layout: certificate(() => unread.receipt.layoutCertification), svg: certificate(() => rendered.receipt.layoutCertification) }
      }
      expect(read).toEqual(Object.fromEntries(Object.keys(edits).map(name => [name, asked])))
    } finally { switched.mockRestore() }
  })

  // The test preload turns Scene assertions on, which takes the Scene path; the
  // direct path runs with them off.
  it('the direct path keeps and looks up no drawing until the read', () => {
    const probe = `
      const root = ${JSON.stringify(new URL('..', import.meta.url).href)};
      const { layoutMermaidWithReceipt } = await import(root + 'agent/index.ts');
      const { withPerformanceObserver } = await import(root + 'performance-observations.ts');
      const events = [];
      withPerformanceObserver(event => {
        if (event.kind === 'cache' && (event.owner === 'direct-drawing' || event.owner === 'positioned-scene')) events.push(event.owner + ' ' + event.outcome);
        if (event.kind === 'work' && event.owner === 'request-layout') events.push('layout');
      }, () => {
        const unread = layoutMermaidWithReceipt('flowchart LR\\n  A --> B');
        events.push('read ' + unread.receipt.layoutCertification.status);
      });
      console.log(JSON.stringify(events));
    `
    const result = Bun.spawnSync([process.execPath, '-e', probe], { cwd: `${import.meta.dir}/../..`, env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: '0' }, stdout: 'pipe', stderr: 'pipe' })
    expect({ status: result.exitCode, error: new TextDecoder().decode(result.stderr) }).toEqual({ status: 0, error: '' })
    // The one layout is the render's; the one miss is the read's own drawing
    // of the kept layout, which asks.
    expect(JSON.parse(new TextDecoder().decode(result.stdout))).toEqual(['layout', 'direct-drawing miss', 'read passed'])
  }, 60000)
})

it('a requested pair shares placement while each receipt keeps its own evidence', () => {
  // The unit preloader installs a stand-in staged writer. Exercise the real
  // package selection in a clean process, including the private Gantt fallback.
  const probe = `
    import { renderMermaidSVGAndLayoutWithReceipts, renderMermaidSVGWithReceipt, layoutMermaidWithReceipt, verifyMermaid, verifyMermaidWithReceipts } from './src/agent/index.ts'
    import { withCandidateDefect } from './src/__tests__/helpers/basalt-public.ts'
    import { rectangleFromSize } from './src/shared/rectangle.ts'
    import { withPerformanceObserver } from './src/performance-observations.ts'
    import { strict as assert } from 'node:assert'
    import { withPerformanceExperiments } from './src/experimental-performance.ts'
    const cases = [
      ['flowchart LR\\nA --> B', 1, 2],
      ['pie\\n "木星": 5', 1, 1],
      ['gantt\\ndateFormat YYYY-MM-DD\\nA :a, 2026-01-01, 1d', 2, 2],
    ]
    for (const [source, layouts, checks] of cases) {
      const drawing = renderMermaidSVGWithReceipt(source), positioned = layoutMermaidWithReceipt(source)
      const expected = [drawing.svg, JSON.stringify(positioned.layout), JSON.stringify(drawing.receipt), JSON.stringify(positioned.receipt)]
      const work = {}
      const pair = withPerformanceExperiments(['text-spans'], () => withPerformanceObserver(e => {
        if (e.kind === 'work') work[e.owner] = (work[e.owner] ?? 0) + e.units
      }, () => renderMermaidSVGAndLayoutWithReceipts(source)))
      assert.equal(work['request-layout'], layouts)
      assert.equal(work['paint-certification'], checks)
      assert.equal(pair.drawing.svg, expected[0])
      assert.equal(JSON.stringify(pair.positioned.layout), expected[1])
      pair.positioned.layout.nodes.length = 0
      const proof = pair.positioned.receipt.layoutCertification
      assert.equal(JSON.stringify(pair.positioned.receipt), expected[3])
      if (source.startsWith('pie')) {
        assert.equal(proof.status, 'unverified')
        assert.notEqual(proof.issues, pair.drawing.receipt.layoutCertification.issues)
        if (!Object.isFrozen(proof.issues)) proof.issues.length = 0
      }
      assert.equal(JSON.stringify(pair.drawing.receipt), expected[2])
    }
    // A verification has its own writable layout and, for unmeasured text,
    // writable findings. Editing either must leave both public outputs intact.
    for (const source of ['flowchart LR\\nA --> B\\nclick A call cb', 'pie\\n "木星": 5', 'stateDiagram-v2']) {
      const verdict = verifyMermaid(source)
      const svg = renderMermaidSVGWithReceipt(source), layout = layoutMermaidWithReceipt(source)
      const expected = [JSON.stringify(verdict), svg.svg, JSON.stringify(layout.layout), JSON.stringify(layout.receipt), JSON.stringify(svg.receipt)]
      const work = {}
      const { verification, drawing, positioned } = withPerformanceExperiments(['text-spans'], () => withPerformanceObserver(e => {
        if (e.kind === 'work') work[e.owner] = (work[e.owner] ?? 0) + e.units
      }, () => verifyMermaidWithReceipts(source)))
      assert.equal(JSON.stringify(verification), expected[0])
      if (source.startsWith('flowchart')) {
        assert.equal(work['request-layout'], 1)
        assert.equal(verification.warnings[0].line, 3)
      } else if (source.startsWith('pie')) {
        assert.equal(verification.layoutCertification.status, 'unverified')
        verification.layoutCertification.issues.length = 0
      } else {
        assert.equal(verification.ok, false)
        assert.equal(verification.warnings[0].code, 'EMPTY_DIAGRAM')
      }
      verification.layout.nodes.length = 0
      assert.equal(drawing.svg, expected[1])
      assert.equal(JSON.stringify(positioned.layout), expected[2])
      assert.equal(JSON.stringify(positioned.receipt), expected[3])
      assert.equal(JSON.stringify(drawing.receipt), expected[4])
    }
    // A staged SVG has its own paint proof, but its proof and lazy receipt
    // both start with the same geometry that verify exposes to a caller.
    const overlap = withCandidateDefect(state => {
      const [a, b] = state.nodes, box = state.box(a.box)
      state.geometry.setBox(b.box, { owner: b.owner, role: 'node', ...rectangleFromSize(box.x + 4, box.y + 4, box.width, box.height) })
    }, () => verifyMermaidWithReceipts('flowchart LR\\nA[Overlap A]\\nB[Overlap B]'))
    const geometry = overlap.verification.layoutCertification.geometry
    assert.deepEqual(geometry.violations[0].targets, ['A', 'B'])
    const expectedGeometry = structuredClone(geometry)
    geometry.violations[0].targets[0] = 'changed'
    for (const receipt of [overlap.drawing.receipt, overlap.positioned.receipt]) {
      assert.deepEqual(receipt.uncertifiedLayout, expectedGeometry)
      assert.deepEqual(receipt.layoutCertification.geometry, expectedGeometry)
    }
  `
  const result = Bun.spawnSync([process.execPath, '-e', probe], { cwd: `${import.meta.dir}/../..`, env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: '0' }, stdout: 'pipe', stderr: 'pipe' })
  expect({ status: result.exitCode, error: new TextDecoder().decode(result.stderr) }).toEqual({ status: 0, error: '' })
}, 60000)
