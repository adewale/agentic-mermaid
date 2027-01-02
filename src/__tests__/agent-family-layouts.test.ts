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
import { decodeHTML, decodeXML } from 'entities'
import fc from 'fast-check'
import { fcParameters } from './helpers/fc-parameters.ts'
import { startUpstreamMermaid } from './helpers/upstream-mermaid.ts'
import type { RenderedLayout } from '../agent/index.ts'
import { describeMermaidFacts } from '../agent/facts.ts'
import { collectActionRecords } from '../agent/analyze.ts'
import { applyOps, layoutCertificateProof, layoutMermaid, layoutMermaidWithReceipt, measureQuality, parseRegisteredMermaid as parseMermaid, renderMermaidASCIIWithReceipt, renderMermaidSVGWithReceipt, serializeMermaid, verifyMermaid } from '../agent/index.ts'
import { BUILTIN_FAMILY_METADATA } from '../agent/families.ts'
import { withPerformanceObserver } from '../performance-observations.ts'
import { withCertificationAsked } from '../shared/certification-ask.ts'
import * as assertions from '../scene/assertions.ts'
import * as geometryCertification from '../scene/geometry-certification.ts'
import * as typedParse from '../agent/parse.ts'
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
  // A read that throws partway (an interruption, as a Code Mode timeout or a
  // stack overflow ends one) leaves the certificate to compute again: each
  // read stopped there throws what stopped it, and the next read answers what
  // an up-front ask answers, never an error of the read's own. The throw is
  // injected into the certificate's last step, after the drawing it reads
  // from was taken, on the layout's receipt (the positioned path) and on the
  // SVG receipt of a Flowchart (the written graph) and of the other families
  // (the positioned path).
  it('a read stopped partway leaves the certificate to a later read', () => {
    const switched = spyOn(assertions, 'sceneAssertionsSwitch').mockImplementation(() => false)
    const compose = geometryCertification.composeGeometryCertification
    let stop: Error | undefined
    const spy = spyOn(geometryCertification, 'composeGeometryCertification').mockImplementation((...args) => {
      if (stop) throw stop
      return compose(...args)
    })
    try {
      const sources = ['flowchart', 'state', 'class', 'er', 'sequence'].map(id => BUILTIN_FAMILY_METADATA.find(family => family.id === id)!.example!)
      const surfaces = {
        layout: (source: string, options: RenderOptions = {}) => layoutMermaidWithReceipt(source, options).receipt,
        svg: (source: string, options: RenderOptions = {}) => renderMermaidSVGWithReceipt(source, options).receipt,
      }
      const asked = new Map<string, string>()
      let trial = 0
      fc.assert(fc.property(fc.constantFrom(...sources), fc.constantFrom('layout' as const, 'svg' as const), fc.integer({ min: 1, max: 3 }), fc.integer({ min: 1, max: 3 }), (source, surface, stopped, later) => {
        const key = `${surface}\n${source}`
        if (!asked.has(key)) asked.set(key, JSON.stringify(surfaces[surface](`${source}\n%% asked`, { certify: true }).layoutCertification))
        const receipt = surfaces[surface](`${source}\n%% read ${trial++}`)
        const reads: string[] = []
        for (let read = 0; read < stopped + later; read++) {
          const thrown = new Error(`stopped at read ${read}`)
          stop = read < stopped ? thrown : undefined
          try { reads.push(JSON.stringify(receipt.layoutCertification)) } catch (error) { reads.push(error === thrown ? 'stopped' : String(error)) } finally { stop = undefined }
        }
        expect(reads).toEqual([...Array(stopped).fill('stopped'), ...Array(later).fill(asked.get(key))])
      }), fcParameters({ numRuns: 30, includeErrorInReport: true }))
    } finally { spy.mockRestore(); switched.mockRestore() }
  })
})

// Owner decision 104(3): the layout call of a built-in family's source reads
// only the family the request resolved, so it parses the source only when
// regions, actions or debug read the diagram.
describe('a layout call parses its source only to read it', () => {
  const parses = <T>(run: () => T): number => {
    const spy = spyOn(typedParse, 'parseRegisteredMermaid')
    try { run(); return spy.mock.calls.length } finally { spy.mockRestore() }
  }
  const laidOut = BUILTIN_FAMILY_METADATA.filter(family => family.example && (() => { try { layoutMermaidWithReceipt(family.example!); return true } catch { return false } })())
  const ASKS: Array<Parameters<typeof layoutMermaidWithReceipt>[1]> = [{}, { regions: true }, { actions: true }, { debug: true }]

  it('a plain layout does not parse; regions, actions and debug do', () => {
    const counts = (options: Parameters<typeof layoutMermaidWithReceipt>[1]) => Object.fromEntries(laidOut.map(family => [family.id, parses(() => layoutMermaidWithReceipt(family.example!, options))]))
    expect(laidOut.length).toBeGreaterThan(20)
    expect(counts({})).toEqual(Object.fromEntries(laidOut.map(family => [family.id, 0])))
    for (const ask of ['regions', 'actions', 'debug']) expect(counts({ [ask]: true })).toEqual(Object.fromEntries(laidOut.map(family => [family.id, 1])))
  })

  // Owner decision 106(5): a source both calls refuse fails the layout call
  // with the SVG call's error class and message, asked or not: never the
  // family hook's wrapper, nor the typed parse's errors. Owner decision
  // 108(4): under strict safety a sketched look's layout certifies the
  // sketched paint the SVG call draws, so the layout call draws what that
  // call draws and refuses what it refuses.
  const failure = (run: () => unknown): { name: string; message: string } | 'drawn' => { try { run() } catch (error) { return { name: (error as Error).name, message: (error as Error).message } } return 'drawn' }
  const sketchedStrict = (style: string): RenderOptions => ({ layoutSafety: 'strict', style })
  it.each<[string, string, RenderOptions?, 'drawn'?]>([
    ['Flowchart syntax', 'flowchart TD\nA -->'],
    ['GitGraph syntax', 'gitGraph\n  com'],
    ['Mindmap syntax', 'mindmap'],
    ['a Quadrant coordinate', 'quadrantChart\n  A: [1.5, 0.5]'],
    ['a Sequence participant ID', 'sequenceDiagram\nactor @'],
    ['a syntax error the typed parse keeps', 'pie titl'],
    ['a grammar reader', 'wardley-beta\nt'],
    ['an untyped parser Error', 'block'],
    ['a Usecase grammar', 'usecase-beta\n%'],
    ['a Gantt directive', 'gantt\n  ti'],
    ['an authored colour', 'block\n  A\n  style A fill:#969,stroke:#33'],
    ['a Quadrant colour', 'quadrantChart\n  A: [0.5, 0.5] color: "x;{}"'],
    ['a reference read as content', 'gitGraph\n  commit\n  branch devel&#32;op', {}, 'drawn'],
    ['a reference where syntax is required', 'gitGraph\n  commit\n  branch devel op&#32;'],
    ['an entity-separated header', 'pie&#32;title'],
    ['a layout certification', 'quadrantChart\n  P: [1, 1] radius: 30'],
    ['an ER route', 'erDiagram\ndirection BT\nsubgraph outer\nsubgraph inner\nend\nend\ninner ||--o| inner : ""\ninner }|..|{ inner : r\nouter ||..o{ E : r'],
    ['a Flowchart layout hint', 'flowchart LR\n  A --> B', { layoutHints: { ranks: { Zq: 1 } } }],
    ['a State layout hint', 'stateDiagram-v2\n  A --> B', { layoutHints: { adjacent: [['A', 'Zq']] } }],
    ['a strict hand-drawn Flowchart marker', 'graph TD\n  A --> B', sketchedStrict('hand-drawn')],
    ['a strict watercolor State marker', 'stateDiagram-v2\n  [*] --> A', sketchedStrict('watercolor')],
    ['a strict hand-drawn Flowchart', 'flowchart LR\n  A[Start]', sketchedStrict('hand-drawn'), 'drawn'],
    ['a strict watercolor Sequence', 'sequenceDiagram\n  A->>B: hi', sketchedStrict('watercolor'), 'drawn'],
    ['a strict excalidraw ER', 'erDiagram\n  A ||--o{ B : r', sketchedStrict('excalidraw'), 'drawn'],
  ])('%s: the layout call draws or refuses as the SVG call does', (_name, source, options = {}, drawn) => {
    const svg = failure(() => renderMermaidSVGWithReceipt(source, options))
    expect(svg === 'drawn').toBe(drawn === 'drawn')
    for (const ask of ASKS) expect({ ask, failure: failure(() => layoutMermaidWithReceipt(source, { ...options, ...ask })) }).toEqual({ ask, failure: svg })
  })

  // A character reference is content, never syntax (owner decision 110). One
  // in the header (the keyword and its options, the separator after them, a
  // line break on the header line, whitespace before the keyword) is refused
  // with one message, the same on every surface: the drawing, the terminal
  // text, the layout asked or not, the typed parse and verify.
  it.each<[string, string, number]>([
    ['journey&#32;section Work\nShip: 5: Me', '&#32;', 1],
    ['journey&#10;section Work\nShip: 5: Me', '&#10;', 1],
    ['kanban&#10;a', '&#10;', 1],
    ['kanban;&#32;a', '&#32;', 1],
    ['kanban&nbsp;a', '&nbsp;', 1],
    ['requirementDiagram&#10;requirement r {\nid: 1\n}', '&#10;', 1],
    ['block&#10;a', '&#10;', 1],
    ['mindmap&#32;root', '&#32;', 1],
    ['treeView-beta&#10;  "src/"', '&#10;', 1],
    ['C4Context&#10;  Person(user, "Customer")', '&#10;', 1],
    ['agentflow-beta&#10; A[Plan]@{ shape: task }', '&#10;', 1],
    ['flowchart TD&#10;  A[Start] --> B', '&#10;', 1],
    ['flowchart LR&#59;A-->B', '&#59;', 1],
    ['flowchart&#32;LR\nA[&lt;b&gt;Start&lt;/b&gt;] --> B[Finish]', '&#32;', 1],
    ['timeline&#32;TB\n  2020 : Launch', '&#32;', 1],
    ['erDiagram&#32;A ||--o{ B : r', '&#32;', 1],
    ['erDiagram &#10;A ||--o{ B : r', '&#10;', 1],
    ['erDiagram&amp;#32;A ||--o{ B : r', '&amp;', 1],
    ['gitGraph&#32;  commit\n  commit', '&#32;', 1],
    ['stateDiagram-v2&#13;&#10;A --> B', '&#13;', 1],
    ['stateDiagram-v2&#59;A --> B', '&#59;', 1],
    ['xychart-beta&#32;horizontal\n  bar [1, 2]', '&#32;', 1],
    ['xychart-beta horizontal&#32;\n  bar [1, 2]', '&#32;', 1],
    ['cynefin-beta&#32;complex\n  "Explore"', '&#32;', 1],
    ['sequenceDiagram&#8232;A->>B: hi', '&#8232;', 1],
    ['&#101;rDiagram A ||--o{ B : r', '&#101;', 1],
    ['&#106;ourney section Work\nShip: 5: Me', '&#106;', 1],
    ['classDia&#103;ram\nclass A', '&#103;', 1],
    ['&#10;journey&#32;section Work\nShip: 5: Me', '&#10;', 1],
    ['&#13;&#10;kanban&#10;a', '&#13;', 1],
    ['---\ntitle: T\n---\n&#10;kanban&#10;a', '&#10;', 4],
    ['%% c\n%% d\nerDiagram&#32;A ||--o{ B : r', '&#32;', 3],
    ['%%{init: {"theme": "dark"}}%%&#10;kanban&#10;a', '&#10;', 1],
  ])('%j is refused on every surface for its reference %j', (source, reference, line) => {
    const message = `Character reference ${reference} on line ${line} stands where Mermaid syntax is required; write the character itself`
    const refused = { name: 'MermaidReferenceSyntaxError', message }
    expect(failure(() => renderMermaidSVGWithReceipt(source))).toEqual(refused)
    expect(failure(() => renderMermaidASCIIWithReceipt(source))).toEqual(refused)
    for (const ask of ASKS) expect({ ask, failure: failure(() => layoutMermaidWithReceipt(source, ask)) }).toEqual({ ask, failure: refused })
    expect(parseMermaid(source)).toEqual({ ok: false, error: [{ code: 'REFERENCE_AS_SYNTAX', message, line }] })
    const verified = verifyMermaid(source)
    expect(verified.ok).toBe(false)
    expect(verified.warnings).toEqual([expect.objectContaining({ code: 'RENDER_FAILED', origin: 'source', reason: message })])
  })

  // Every surface detects a family with its one detector (owner decision
  // 111): words after a family's header that it does not take on that line
  // are refused with one message, where the drawing used to report a
  // descriptor mismatch and the typed parse read the header loosely (and
  // wrote `classDiagram foo` back as `classDiagram`).
  it.each<[string, string, string, number]>([
    ['classDiagram foo\n  class A', 'classDiagram', 'foo', 1],
    ['classDiagram-v2 direction RL\n  class A', 'classDiagram-v2', 'direction RL', 1],
    ['stateDiagram-v2 direction LR\n  A --> B', 'stateDiagram-v2', 'direction LR', 1],
    ['gantt foo\n  title T', 'gantt', 'foo', 1],
    ['sankey-beta foo\nA,B,1', 'sankey-beta', 'foo', 1],
    ['gitGraph LR foo\n  commit', 'gitGraph LR', 'foo', 1],
    ['kanban foo\n  a', 'kanban', 'foo', 1],
    ['packet-beta foo\n  0-1: "a"', 'packet-beta', 'foo', 1],
    ['---\ntitle: T\n---\n%% c\nclassDiagram   foo bar %% z\n  class A', 'classDiagram', 'foo bar', 5],
    ['%%{init: {\n"theme": "dark"\n}} %%\nclassDiagram foo\n  class A', 'classDiagram', 'foo', 4],
    ['flowchart foo\n  A', 'flowchart', 'foo', 1],
  ])('%j is refused on every surface for the words after its header', (source, header, words, line) => {
    const message = `${JSON.stringify(words)} after the ${header} header on line ${line} is not read on the header line; write it on a line of its own or remove it`
    const refused = { name: 'MermaidHeaderWordsError', message }
    expect(failure(() => renderMermaidSVGWithReceipt(source))).toEqual(refused)
    expect(failure(() => renderMermaidASCIIWithReceipt(source))).toEqual(refused)
    for (const ask of ASKS) expect({ ask, failure: failure(() => layoutMermaidWithReceipt(source, ask)) }).toEqual({ ask, failure: refused })
    expect(parseMermaid(source)).toEqual({ ok: false, error: [{ code: 'HEADER_WORDS_NOT_TAKEN', message, line }] })
    const verified = verifyMermaid(source)
    expect(verified.ok).toBe(false)
    expect(verified.warnings).toEqual([expect.objectContaining({ code: 'RENDER_FAILED', origin: 'source', reason: message })])
  })

  // A family whose header line holds statements reads a reference in them as
  // content: the statement draws the same on the header line as on its own.
  it.each(['wardley-beta', 'railroad-beta', 'railroad-ebnf-beta', 'railroad-abnf-beta', 'railroad-peg-beta', 'cynefin-beta', 'xychart-beta', 'pie', 'radar-beta', 'timeline', 'journey', 'gantt', 'quadrantChart'])('%s title R&amp;D draws as the title on its own line', header => {
    const title = 'title R&amp;D Caf&eacute; &#38; &lt;b&gt;'
    const drawn = (source: string) => { try { return renderMermaidSVGWithReceipt(source).svg } catch (error) { return failure(() => { throw error }) } }
    expect(drawn(`${header} ${title}`)).toEqual(drawn(`${header}\n${title}`))
    expect(failure(() => renderMermaidSVGWithReceipt(`${header} ${title}`))).not.toEqual(expect.objectContaining({ name: 'MermaidReferenceSyntaxError' }))
  })

  // A reference after the header is the family's content, on every surface:
  // the drawing, the terminal text, and the typed body, drawn as parsed and
  // as written back.
  it.each([
    ['sequenceDiagram\n  A->>B: x&#59;y', 'x;y'],
    ['%% c&#10;\nflowchart LR\n  A[x&#59;y] --> B', 'x;y'],
    ['journey\ntitle Day&#32;one\nsection Work\nShip: 5: Me', 'Day one'],
    ['gitGraph\n  commit id:"R&amp;D" tag:"v&lt;1&gt; Caf&eacute;"\n  branch f&amp;g\n  commit msg:"a&#58;b"\n  checkout main\n  merge "f&amp;g"', 'v<1> Café'],
    ['gitGraph\n  commit id:"x\\&amp;y"', 'x&amp;y'],
    ['timeline\n  title R&amp;D Caf&eacute; &lt;b&gt; &#38;\n  2025 : A&amp;B\n  section S&amp;T\n  2026 : x', 'R&D Café <b> &'],
    ['xychart-beta\n  title R&amp;D\n  x-axis [A&amp;B, "Q&lt;2&gt;"]\n  bar "s&#59;1" [1 "p&amp;q", 2]', 'R&D'],
    ['xychart-beta\n  title "x &amp;amp; y"\n  x-axis [Q1, Q2]\n  bar [1, 2]', 'x &amp; y'],
    ['gantt\n  title R&amp;D Caf&eacute;\n  dateFormat YYYY-MM-DD\n  section S&amp;T\n  Build &lt;x&gt; :a1, 2026-01-01, 3d', 'R&D Café'],
    ['gantt\n  dateFormat YYYY-MM-DD\n  section S&amp;T\n  x &amp;amp; y :a1, 2026-01-01, 3d', 'x &amp; y'],
    ['block-beta\n  A["x &amp;lt;y"] B["Caf&eacute; #35;"]', 'x &lt;y'],
    ['erDiagram\n&#65; ||--o{ B : x\nB ||--o{ C : y', 'A'],
    ['erDiagram\n"R&amp;D" ||--o{ B : "x&amp;y"\nB { string n "Caf&eacute; &lt;br&gt;" }', 'Café <br>'],
    // Authored text shaped like a reference's marker is text.
    ...[
      'quadrantChart\n  title x\uFB02\u00A441\u00B6\u00DFy', 'classDiagram\n  class A["x\uFB02\u00A441\u00B6\u00DFy"]', 'classDiagram\n  A --> B : x\uFB02\u00A441\u00B6\u00DFy', 'classDiagram\n  class A\n  note for A "x\uFB02\u00A441\u00B6\u00DFy"',
      'radar-beta\n  title x\uFB02\u00A441\u00B6\u00DFy\n  axis a, b\n  curve c{1, 2}', 'requirementDiagram\n  requirement r {\n    text: "x\uFB02\u00A441\u00B6\u00DFy"\n  }', 'xychart-beta\n  title "x\uFB02\u00A441\u00B6\u00DFy"\n  x-axis [a, b]\n  bar [1, 2]',
      'gantt\n  dateFormat YYYY-MM-DD\n  x\uFB02\u00A441\u00B6\u00DFy :a1, 2026-01-01, 1d', 'timeline\n  2025 : x\uFB02\u00A441\u00B6\u00DFy', 'block-beta\n  A["x\uFB02\u00A441\u00B6\u00DFy"]', 'erDiagram\n  A["x\uFB02\u00A441\u00B6\u00DFy"]', 'gitGraph\n  commit id:"x\uFB02\u00A441\u00B6\u00DFy"',
    ].map(source => [source, 'x\uFB02\u00A441\u00B6\u00DFy']),
    // Authored text shaped like Mermaid's entity marker is text too, in every
    // family, never the code Mermaid's pre-parser reads it as.
    ...[
      'flowchart TD\n  A["xM"] --> B', 'swimlane-beta\n  A["xM"] --> B', 'stateDiagram-v2\n  A : xM', 'sequenceDiagram\n  A->>B: xM', 'classDiagram\n  class A["xM"]', 'erDiagram\n  A["xM"]',
      'pie\n  "xM" : 1', 'journey\n  section s\n    xM: 5: Me', 'timeline\n  2025 : xM', 'xychart-beta\n  title "xM"\n  x-axis [a, b]\n  bar [1, 2]', 'kanban\n  Todo\n    t[xM]',
      'C4Context\n  Person(p, "xM")', 'gantt\n  dateFormat YYYY-MM-DD\n  title xM\n  section s\n  T :a1, 2026-01-01, 1d', 'gantt\n  dateFormat YYYY-MM-DD\n  xM :a1, 2026-01-01, 1d',
      'mindmap\n  root[xM]', 'treemap-beta\n  "xM": 1', 'ishikawa-beta\n  xM', 'block-beta\n  A["xM"]', 'quadrantChart\n  title xM', 'gitGraph\n  commit id:"xM"',
      // Unquoted XYChart text too.
      'xychart-beta\n  title xM\n  x-axis [a, b]\n  bar [1, 2]', 'xychart-beta\n  x-axis [xM, b]\n  bar [1, 2]', 'xychart-beta\n  x-axis xM [a, b]\n  bar [1, 2]',
      'xychart-beta\n  x-axis [a, b]\n  y-axis xM 0 --> 5\n  bar [1, 2]', 'xychart-beta\n  x-axis [a, b]\n  bar xM [1, 2]',
    ].map(source => [source.replace('xM', 'x\uFB02\u00B0\u00B065\u00B6\u00DFy'), 'x\uFB02\u00B0\u00B065\u00B6\u00DFy']),
    ['xychart-beta\n  title x\uFB02\u00B0\u00B6\u00DFy\n  x-axis [a, b]\n  bar [1, 2]', 'x\uFB02\u00B0\u00B6\u00DFy'],
    // Entity codes and reference markers are read in one pass: a code that
    // spells the marker's opener before authored `¤41¶ß` makes no marker.
    ...[
      'classDiagram\n  class A["T"]', 'classDiagram\n  class A\n  note for A "T"', 'classDiagram\n  class A\n  note "T"', 'classDiagram\n  A --> B : T',
      'classDiagram\n  A "T" --> B', 'classDiagram\n  class A {\n    <<T>>\n  }', 'gantt\n  dateFormat YYYY-MM-DD\n  T :a1, 2026-01-01, 1d',
      'timeline\n  2025 : T', 'xychart-beta\n  title "T"\n  x-axis [a, b]\n  bar [1, 2]',
    ].map(source => [source.replace('T', '#64258;\u00A441\u00B6\u00DF'), '\uFB02\u00A441\u00B6\u00DF']),
    ['classDiagram\n  class A["#64258;\u00A4110000\u00B6\u00DF"]', '\uFB02\u00A4110000\u00B6\u00DF'],
    // A `#` a reference spells in a Class member is shown once: with what
    // follows it, it is no entity code.
    ['classDiagram\n  class A {\n    +x&#35;59;y int\n  }', 'x#59;y int'],
    ['classDiagram\n  class A {\n    +f(a&#35;60;b) int\n  }', 'f(a#60;b)'],
    // However far the code's `;` is from the `#`.
    [`classDiagram\n  class A {\n    +x&#35;${'a'.repeat(48)};z\n  }`, `x#${'a'.repeat(48)};z`],
    // A State reference is read once with the codes around it.
    ...['A --> B : T', 'A : T', 'note "T" as N1'].flatMap(form => [['x&#35;65;y', 'x#65;y'], ['x&#35;59;y', 'x#59;y'], ['a&#92;nb', 'a\\nb']]
      .map(([label, shown]) => [`stateDiagram-v2\n  ${form.replace('T', label!)}`, shown!])),
    // A backslash a Sequence reference spells starts no `\n` line break.
    ...['A->>B: q&#92;nz', 'Note over A: q&#92;nz', 'participant A as q&#92;nz'].map(field => [`sequenceDiagram\n  ${field}`, 'q\\nz']),
    // A field read as written reads a reference once, with the codes around
    // it: none is read again as a code, and a backslash one spells starts no
    // `\n`.
    ...['mindmap\n  root["T"]', 'mindmap\n  T',
      'kanban\n  Col\n    t[T]', 'kanban\n  T', 'treemap-beta\n  "T": 1', 'ishikawa-beta\n  T\n    c',
    ].flatMap(form => [['x&#35;59;y', 'x#59;y'], ['R&#38;D', 'R&D'], ['a&#44;b', 'a,b'], ['x&#92;ny', 'x\\ny']].map(([label, shown]) => [form.replace(/T/g, label!), shown!])),
    // An Ishikawa label holds no line break: one a reference spells is a space.
    ['ishikawa-beta\n  a&#10;b\n    c', 'a b'],
  ])('%j draws its reference as content', (source, text) => {
    const svg = renderMermaidSVGWithReceipt(source).svg
    const texts = (drawn: string) => [...drawn.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)].map(match => decodeXML(match[1]!.replace(/<[^>]*>/g, '')))
    expect(texts(svg).some(drawn => drawn.includes(text))).toBe(true)
    expect(renderMermaidASCIIWithReceipt(source).text).toContain(text)
    const parsed = parseMermaid(source)
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.error))
    expect(texts(renderMermaidSVGWithReceipt(parsed.value).svg)).toEqual(texts(svg))
    expect(texts(renderMermaidSVGWithReceipt(serializeMermaid(parsed.value)).svg)).toEqual(texts(svg))
  })

  // An accessibility value is read once, by its family's one reader, as
  // written: a reference is content (a line break it spells stays in the
  // value), marker-shaped text is text, and a code a reference spells is no
  // code. The accessible title and description show it so from the source,
  // the typed parse and the written source alike.
  it.each<[string, string]>([
    ...[
      ['x\uFB02\u00A441\u00B6\u00DFy', 'x\uFB02\u00A441\u00B6\u00DFy'], ['x#64258;\u00A43c.73.76.67\u00B6\u00DFy', 'x\uFB02\u00A43c.73.76.67\u00B6\u00DFy'],
      ['x\uFB02\u00A4110000\u00B6\u00DFy', 'x\uFB02\u00A4110000\u00B6\u00DFy'], ['x#35;65;y', 'x#65;y'], ['x&#35;y', 'x#y'], ['caf&eacute; R&amp;D', 'caf\u00E9 R&D'],
      ['&#x2003;x&#x2003;', '\u2003x\u2003'],
    ].map(([value, shown]): [string, string] => [`timeline\n  accTitle: ${value}\n  accDescr {\n    ${value}\n  }\n  2025 : e`, shown!]),
    ...['flowchart LR\n  A', 'sequenceDiagram\n  A->>B: m', 'pie\n  "a" : 1', 'gitGraph\n  commit', 'mindmap\n  root', 'kanban\n  Todo'].flatMap(family => [
      ['a&#10;b', 'a\nb'], ['x&#35;59;y', 'x#59;y'], ['x&amp;#59;y', 'x&;y'], ['&#x2003;x&#x2003;', '\u2003x\u2003'], ['R&amp;D', 'R&D'],
    ].map(([value, shown]): [string, string] => [family.replace('\n', `\n  accTitle: ${value}\n  accDescr: ${value}\n`), shown!])),
    ...['journey\n  section s\n    t: 5: Me', 'treemap-beta\n  "a": 1', 'timeline\n  2025 : e'].flatMap(family => [['a&#10;b', 'a\nb'], ['&#x2003;x&#x2003;', '\u2003x\u2003'], ['R&amp;D', 'R&D']]
      .map(([value, shown]): [string, string] => [family.replace('\n', `\n  accTitle: ${value}\n  accDescr: ${value}\n`), shown!])),
    // A noncharacter and a control are shown as every drawn text shows them.
    ...['flowchart LR\n  A', 'sequenceDiagram\n  A->>B: m', 'classDiagram\n  class A', 'erDiagram\n  A ||--o{ B : x', 'architecture-beta\n  service a(server)[A]', 'xychart-beta\n  bar [1, 2]', 'journey\n  section s\n    t: 5: Me', 'timeline\n  2025 : e', 'kanban\n  Todo'].flatMap(family => [['a&#64976;b', 'a\uFFFDb'], ['a&#127;b', 'a?b']]
      .map(([value, shown]): [string, string] => [family.replace('\n', `\n  accTitle: ${value}\n  accDescr: ${value}\n`), shown!])),
    // A brace a reference spells ends no block.
    ...['flowchart LR\n  A', 'sequenceDiagram\n  A->>B: m', 'kanban\n  Todo'].map((family): [string, string] => [family.replace('\n', '\n  accTitle: a &#123; b\n  accDescr {\n    a &#123; b\n  }\n').replace(/&#123;/g, '&#125;'), 'a } b']),
    // A line break a reference spells ends no directive.
    ...['stateDiagram-v2\n  A --> B', 'kanban\n  Todo', 'sankey-beta\n  A,B,1', 'architecture-beta\n  service a(server)[A]', 'packet-beta\n  0-15: "S"', 'treeView-beta\n  root'].flatMap(family => [['a&#10;b', 'a\nb'], ['a&#13;b', 'a\nb']]
      .map(([value, shown]): [string, string] => [family.replace('\n', `\n  accTitle: ${value}\n  accDescr: ${value}\n`), shown!])),
  ])('%j shows its accessibility text as content', (source, shown) => {
    const accessible = (svg: string) => [...svg.matchAll(/<(title|desc)\b[^>]*>([\s\S]*?)<\/\1>/g)].map(match => decodeXML(match[2]!))
    expect(accessible(renderMermaidSVGWithReceipt(source).svg)).toEqual([shown, shown])
    const parsed = parseMermaid(source)
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.error))
    expect(accessible(renderMermaidSVGWithReceipt(parsed.value).svg)).toEqual([shown, shown])
    const written = serializeMermaid(parsed.value)
    expect(accessible(renderMermaidSVGWithReceipt(written).svg)).toEqual([shown, shown])
    expect(written).not.toMatch(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/)
    const reread = parseMermaid(written)
    if (!reread.ok) throw new Error(JSON.stringify(reread.error))
    expect(reread.value.body).toEqual(parsed.value.body)
  })

  // A reference in the body is content to the family's one reader, so where
  // the grammar needs syntax it spells none: every surface reads the source
  // the same way, and refuses it with one message where it refuses.
  it.each([
    'gitGraph\n&#99;ommit\ncommit',
    'gitGraph\n&#32;commit\ncommit',
    'gitGraph\n  commit id&#58;"base"',
    'gitGraph\n  commit id:"base&#34;',
    'gitGraph\n  branch b\n  commit\n  checkout main\n  commit\n  merge b id&#58;"m"',
    'gitGraph\n  commit type:&#72;IGHLIGHT',
    'timeline\n  2025 &#58; Alpha : Beta\n  2026 : GA',
    'timeline\n  2025 : Alpha &#58; Beta\n  2026 &#58; GA',
    'timeline\n  2025 : a&#10;b',
    'xychart-beta\n  x-axis [Q1&#44; Q2, Q3]\n  bar [1, 2]',
    'xychart-beta\n  x-axis [Q1, Q2&#44; Q3]\n  bar [1, 2]',
    'xychart-beta\n  title R&amp;D&#59; x-axis [A, B]\n  bar [1, 2]',
    'gantt\n  dateFormat YYYY&#45;MM-DD\n  Implement :a1, 2026-01-05, 5d',
    'gantt\n  dateFormat YYYY-MM-DD\n  Implement :a1&#44; 2026-01-05, 5d',
    'gantt\n  dateFormat YYYY-MM-DD\n  Implement :a1, 2026-01-05, 5d\n  Review :after a1&#44; 2d',
    'gantt\n  dateFormat YYYY-MM-DD\n  Implement :a1, 2026-01-05, 5d&#59; Review :a2, 2026-01-06, 2d',
    'block-beta\n  A&#91;"API"] B["Database"]',
    // A note's target, like a relation's end, is a name and no reference.
    'classDiagram\n  class A\n  class AB\n  note for A&#66; "x"',
  ])('%j reads its body references with one reader on every surface', source => {
    const drawn = failure(() => renderMermaidSVGWithReceipt(source))
    expect(failure(() => renderMermaidASCIIWithReceipt(source))).toEqual(drawn)
    for (const ask of ASKS) expect({ ask, failure: failure(() => layoutMermaidWithReceipt(source, ask)) }).toEqual({ ask, failure: drawn })
    const parsed = parseMermaid(source)
    const verified = verifyMermaid(source)
    if (drawn === 'drawn') {
      if (!parsed.ok) throw new Error(JSON.stringify(parsed.error))
      expect(renderMermaidSVGWithReceipt(parsed.value).svg).toBe(renderMermaidSVGWithReceipt(source).svg)
      expect(verified.ok).toBe(true)
    } else {
      // The typed parse refuses with the drawing's message, keeps the source
      // as written (an opaque body), or holds what the drawing refuses to
      // schedule (a Gantt date); verify reports the drawing's refusal.
      if (!parsed.ok) expect(parsed.error.map(error => error.message)).toEqual([drawn.message])
      else if (parsed.value.body.kind !== 'opaque') expect(failure(() => renderMermaidSVGWithReceipt(parsed.value))).toEqual(drawn)
      expect(verified.ok).toBe(false)
      expect(verified.warnings).toContainEqual(expect.objectContaining({ reason: expect.stringContaining(drawn.message) }))
    }
  })

  // A reference is one unit of a class name, whose identity is its spelling
  // (as a backtick name's is in Mermaid) and which shows it read: `A&#66;`
  // is a class of its own, shown `AB`, beside the class `AB`. Every surface
  // names the same classes, the writer writes the name in backticks, and
  // verify reports the bare form, which Mermaid rejects.
  it.each([
    ['classDiagram\n  class A\n  class AB\n  note for A&#66; "x"', ['A', 'AB', 'A&#66;']],
    ['classDiagram\n  class AB\n  A&#66; --> C', ['AB', 'A&#66;', 'C']],
    ['classDiagram\n  A&amp;B --> C : x&#38;y\n  class Caf&eacute;\n  Caf&eacute; : +int x', ['A&amp;B', 'C', 'Caf&eacute;']],
  ] as const)('%j holds a reference in a class name', (source, ids) => {
    const parsed = parseMermaid(source)
    if (!parsed.ok || parsed.value.body.kind !== 'class') throw new Error('Expected a typed Class body')
    expect(parsed.value.body.classes.map(node => node.id)).toEqual([...ids])
    const layout = layoutMermaid(parsed.value)
    expect(layout.nodes.map(node => node.id).sort()).toEqual([...ids].sort())
    expect(layout.nodes.map(node => node.label).sort()).toEqual(ids.map(id => decodeHTML(id)).sort())
    const written = serializeMermaid(parsed.value)
    const reread = parseMermaid(written)
    if (!reread.ok) throw new Error(JSON.stringify(reread.error))
    expect(reread.value.body).toEqual(parsed.value.body)
    expect(verifyMermaid(source).warnings).toContainEqual(expect.objectContaining({ code: 'UNSUPPORTED_SYNTAX', syntax: 'class_name_reference' }))
    expect(verifyMermaid(written).warnings.filter(warning => warning.code === 'UNSUPPORTED_SYNTAX')).toEqual([])
    const edited = applyOps({ source, ops: [{ kind: 'add_class', id: 'N' }] })
    if (!edited.ok) throw new Error(JSON.stringify(edited.error))
    expect(parseMermaid(edited.source).ok && (parseMermaid(edited.source) as any).value.body.classes.map((node: any) => node.id)).toEqual([...ids, 'N'])
  })

  // Every statement that names a class or a namespace reads the name with
  // one pattern, and the name is its identity as written: a link, click or
  // callback names the class its declaration names, and a class or
  // namespace name shows its references read, as text, on every surface.
  it.each([
    ['classDiagram\n  class `A&amp;B`\n  link `A&amp;B` "https://a.b"', ['A&amp;B'], ['A&B']],
    ['classDiagram\n  class A&amp;B\n  click A&amp;B href "https://a.b"\n  callback A&amp;B "cb"', ['A&amp;B'], ['A&B']],
    ['classDiagram\n  class Café\n  click Café href "https://a.b"', ['Café'], ['Café']],
    ['classDiagram\n  namespace `N&amp;M` {\n    class C\n  }\n  namespace P&lt;i&gt; {\n    class D\n  }\n  class A&lt;b&gt;B', ['C', 'D', 'A&lt;b&gt;B'], ['A<b>B', 'N&M', 'P<i>']],
  ] as const)('%j names each class once, as written', (source, ids, shown) => {
    const parsed = parseMermaid(source)
    if (!parsed.ok || parsed.value.body.kind !== 'class') throw new Error(JSON.stringify(parsed.ok || parsed.error))
    expect(parsed.value.body.classes.map(node => node.id)).toEqual([...ids])
    const reread = parseMermaid(serializeMermaid(parsed.value))
    expect(reread.ok && reread.value.body).toEqual(parsed.value.body)
    const svg = renderMermaidSVGWithReceipt(source).svg
    const drawn = [...svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)].map(match => decodeXML(match[1]!.replace(/<[^>]*>/g, '')))
    const terminal = renderMermaidASCIIWithReceipt(source).text
    for (const text of shown) {
      expect(drawn).toContain(text)
      expect(terminal).toContain(text)
    }
    expect(svg + terminal).not.toMatch(/[\uFB02\u00B6]/)
    for (const record of collectActionRecords(parsed.value)) expect(ids as readonly string[]).toContain(record.target)
  })

  // Two spellings of one class name read the same, which the drawing cannot
  // tell apart: every surface refuses the diagram, whichever statements
  // name it.
  it.each([
    'classDiagram\n  `A&amp;B` --> C\n  `A&#38;B` --> C',
    'classDiagram\n  class `A&amp;B`\n  click `A&#38;B` href "https://a.b"',
    'classDiagram\n  namespace `N&amp;M` {\n    class A\n  }\n  namespace `N&#38;M` {\n    class B\n  }',
  ])('a name spelled by two different references is refused by every surface: %j', source => {
    const parsed = parseMermaid(source)
    expect(parsed.ok && parsed.value.body.kind).toBe('opaque')
    expect(failure(() => renderMermaidSVGWithReceipt(source))).not.toBe('drawn')
    expect(failure(() => renderMermaidASCIIWithReceipt(source))).not.toBe('drawn')
  })

  // A State name shows its references and entity codes read, wherever it
  // is declared or named, and an entity code is one unit of it: the
  // drawing's label is the name the facts state, before and after writing.
  it.each([
    ['stateDiagram-v2\n  state A&amp;B\n  A&amp;B --> C', { 'A&amp;B': 'A&B', C: 'C' }],
    ['stateDiagram-v2\n  A&#59;B\n  C&eacute;\n  D&lt;', { 'A&#59;B': 'A;B', 'C&eacute;': 'Cé', 'D&lt;': 'D<' }],
    ['stateDiagram-v2\n  note right of &#65; : x', { '&#65;': 'A' }],
    ['stateDiagram-v2\n  A#59;B --> C#amp;D\n  state E#59;F {\n    x\n  }', { 'A#59;B': 'A;B', 'C#amp;D': 'C&D', 'E#59;F': 'E;F', x: 'x' }],
  ] as const)('%j draws each State name as the facts state it', (source, shown) => {
    const parsed = parseMermaid(source)
    if (!parsed.ok || parsed.value.body.kind !== 'state') throw new Error('Expected a typed State body')
    const facts = describeMermaidFacts(parsed.value)
    for (const [id, name] of Object.entries(shown)) if (id !== name) expect(facts).toContain(`state ${id} : ${name}`)
    const reread = parseMermaid(serializeMermaid(parsed.value))
    if (!reread.ok) throw new Error(JSON.stringify(reread.error))
    for (const drawn of [parsed.value, reread.value]) {
      const layout = layoutMermaid(drawn)
      const labels = Object.fromEntries([...layout.nodes, ...layout.groups].filter(item => item.id in shown).map(item => [item.id, item.label]))
      expect(labels).toEqual(shown)
    }
  })

  // Writers write a control, and a line or paragraph separator (which
  // Mermaid reads as a line's end), as its reference or code, never raw: a
  // Sequence block label as a message, and a separator in every family but
  // GitGraph, whose STRING holds one raw and reads no reference.
  it.each([
    'sequenceDiagram\n  loop a&#7;b\n    A->>B: x\n  end\n  alt p&#7;q\n    A->>B: y\n  else r&#27;s\n    A->>B: z\n  end\n  box Aqua b&#7;x\n    participant C\n  end',
    ...[
      'sequenceDiagram\n  A->>B: qVz\n  loop lVm\n    A->>B: x\n  end', 'classDiagram\n  A --> B : qVz\n  note for A "nVo"',
      'mindmap\n  root["qVz"]\n    c("cVd")', 'journey\n  title tVu\n  section sVt\n    qVz: 5: Me', 'timeline\n  title tVu\n  2020 : qVz',
      'gantt\n  dateFormat YYYY-MM-DD\n  section s\n    qVz :a, 2024-01-01, 1d',
      'xychart-beta\n  title "tVu"\n  x-axis ["qVz", b]\n  bar [1, 2]', 'kanban\n  Todo\n    a[qVz]', 'treemap-beta\n  "qVz": 1', 'ishikawa-beta\n  qVz\n    cVd',
    ].flatMap(form => [form.replaceAll('V', '&#8232;'), form.replaceAll('V', '&#8233;')]),
  ])('%j is written without a raw control or separator', source => {
    const parsed = parseMermaid(source)
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.error))
    const written = serializeMermaid(parsed.value)
    expect(written).not.toMatch(/[\x01-\x08\x0b\x0c\x0e-\x1f\x7f\u2028\u2029]/)
    const reread = parseMermaid(written)
    expect(reread.ok && reread.value.body).toEqual(parsed.value.body)
  })

  // A reference in a Class member is text, never the `)` it spells, which
  // Mermaid's class database would split as a method.
  it('add_member takes a member whose reference spells a parenthesis', () => {
    const edited = applyOps({ source: 'classDiagram\n  class A', ops: [{ kind: 'add_member', class: 'A', text: '+wq&#41;z' }] })
    if (!edited.ok) throw new Error(JSON.stringify(edited.error))
    const reread = parseMermaid(edited.source)
    expect(reread.ok && reread.value.body.kind === 'class' && reread.value.body.classes[0]!.members).toEqual(['+wq&#41;z'])
    expect(applyOps({ source: 'classDiagram\n  class A', ops: [{ kind: 'add_member', class: 'A', text: '+wq)z' }] }).ok).toBe(false)
  })

  // Mindmap text is written as it reads back: white space beside a line
  // break as its reference, and a default node whose text reads as an
  // accessibility directive kept as written, never turned into one.
  it.each([
    ['mindmap\n  root["q &#13;z"]', 'q \nz'],
    ['mindmap\n  root("a &#10; b&#10;c")', 'a \n b\nc'],
    ['mindmap\n  root\n    &#32;accTitle: x', 'accTitle: x'],
    ['mindmap\n  root\n    accDescr&#58; x', 'accDescr: x'],
  ] as const)('%j is written as it reads back', (source, label) => {
    const parsed = parseMermaid(source)
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.error))
    const written = serializeMermaid(parsed.value)
    const reread = parseMermaid(written)
    if (!reread.ok) throw new Error(JSON.stringify(reread.error))
    if (parsed.value.body.kind === 'mindmap') expect(reread.value.body).toEqual(parsed.value.body)
    expect(reread.value.meta.accessibility).toEqual({})
    for (const drawn of [parsed.value, reread.value]) expect(layoutMermaid(drawn).nodes.map(node => node.label)).toContain(label)
  })

  // A line break or a tab a reference spells in Journey text is drawn as
  // every family draws it: a line break and a space.
  it('Journey draws a line-break or tab reference', () => {
    const source = 'journey\n  title A&NewLine;B\n  section s&#10;t\n    t&#10;u&Tab;v: 5: Me'
    const parsed = parseMermaid(source)
    if (!parsed.ok || parsed.value.body.kind !== 'journey') throw new Error(JSON.stringify(parsed))
    expect([parsed.value.body.title, parsed.value.body.sections[0]!.label, parsed.value.body.sections[0]!.tasks[0]!.text]).toEqual(['A\nB', 's\nt', 't\nu v'])
    expect(renderMermaidASCIIWithReceipt(source).text).toContain('u v')
    const reread = parseMermaid(serializeMermaid(parsed.value))
    expect(reread.ok && reread.value.body).toEqual(parsed.value.body)
  })
})

// A reference is content to every family's one reader, whatever it
// spells: a control or a noncharacter is not refused. The typed body holds
// what it spells (a line break read as a space in a field that holds no
// line break); the drawing shows a tab as a space, another control as `?`
// and a noncharacter as U+FFFD; the writer writes each control back as a
// reference, so its output holds no control the source did not, and reads
// back the same. A reference that spells its field's syntax (a quote, a
// separator, a bracket) is content too. Block's typed body holds its label as
// written, where a control is spelled as its reference.
describe('a reference to any character is content in every family', () => {
  const FIELDS: Array<[family: string, source: (text: string) => string, typed: (body: any) => string, lineBreaks: boolean]> = [
    ['gitGraph', text => `gitGraph\n  commit tag:"${text}"`, body => body.commits[0].tags[0], false],
    ['gitGraph id', text => `gitGraph\n  commit id:"${text}"`, body => body.commits[0].id, false],
    ['timeline', text => `timeline\n  2025 : ${text}`, body => body.sections[0].periods[0].events[0].text, true],
    ['xychart', text => `xychart-beta\n  title "${text}"\n  x-axis [Q1, Q2]\n  bar [1, 2]`, body => body.title, false],
    ['gantt', text => `gantt\n  dateFormat YYYY-MM-DD\n  ${text} :a1, 2026-01-01, 1d`, body => body.sections[0].tasks[0].label, false],
    ['er', text => `erDiagram\n  A["${text}"]`, body => body.entities.find((entity: { id: string }) => entity.id === 'A').label, true],
    ['er relationship', text => `erDiagram\n  A ||--o{ B : "${text}"`, body => body.relations[0].label, true],
    ['block', text => `block-beta\n  A["${text}"]`, body => body.root.children[0].label, true],
    ['class label', text => `classDiagram\n  class A["${text}"]`, body => body.classes[0].label, true],
    ['class cardinality', text => `classDiagram\n  A "${text}" --> B`, body => body.relations[0].fromCardinality, true],
    ['radar curve', text => `radar-beta\n  axis a, b\n  curve c["${text}"]{1, 2}`, body => body.curves[0].label, true],
    ['radar title', text => `radar-beta\n  title ${text}\n  axis a, b\n  curve c{1, 2}`, body => body.title, true],
    ['quadrant point', text => `quadrantChart\n  "${text}": [0.3, 0.6]`, body => body.points[0].label, true],
    ['quadrant axis', text => `quadrantChart\n  x-axis ${text} --> High`, body => body.xAxis.near, true],
    ['requirement text', text => `requirementDiagram\n  requirement R {\n    text: ${text}\n  }`, body => body.requirements[0].text, true],
    ['requirement name', text => `requirementDiagram\n  element "${text}" {\n  }`, body => body.elements[0].name, true],
  ]
  // What each reference spells, and how the drawing shows it.
  const TEXTS: Array<[written: string, spelled: string, shown: string]> = [
    ['alpha&#9;omega', 'alpha\tomega', 'alpha omega'],
    ['alpha&#10;omega', 'alpha\nomega', 'alpha\nomega'],
    ['alpha&#13;omega', 'alpha\romega', 'alpha\nomega'],
    ['alpha&#27;[2Jomega', 'alpha\u001b[2Jomega', 'alpha?[2Jomega'],
    ['alpha&#7;omega', 'alpha\u0007omega', 'alpha?omega'],
    ['alpha&#127;omega', 'alpha\u007fomega', 'alpha?omega'],
    ['alpha&#65534;omega', 'alpha\ufffeomega', 'alpha\ufffdomega'],
    ['alpha&foo;omega', 'alpha&foo;omega', 'alpha&foo;omega'],
    ['alpha&#34;&#44;&#58;&#59;&#93;&#125;&#45;&#45;&gt;omega', 'alpha",:;]}-->omega', 'alpha",:;]}-->omega'],
  ]
  const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/
  const leaves = (svg: string) => [...svg.matchAll(/>([^<>]*)</g)].map(match => decodeXML(match[1]!))
  for (const [family, source, typed, lineBreaks] of FIELDS) for (const [written, spelled, shown] of TEXTS) {
    it(`${family}: ${JSON.stringify(written)}`, () => {
      const text = source(written)
      const lines = lineBreaks ? shown.split('\n') : [shown.replace('\n', ' ')]
      const svg = renderMermaidSVGWithReceipt(text).svg
      for (const line of lines) expect({ family, line, drawn: leaves(svg).some(leaf => leaf.includes(line)) }).toEqual({ family, line, drawn: true })
      // No control reaches the markup, in text, identities or attributes.
      expect(CONTROL.test(svg)).toBe(false)
      const terminal = renderMermaidASCIIWithReceipt(text).text.split('\n')
      for (const line of lines) expect({ family, line, drawn: terminal.some(row => row.includes(line)) }).toEqual({ family, line, drawn: true })
      const parsed = parseMermaid(text)
      if (!parsed.ok) throw new Error(JSON.stringify(parsed.error))
      const value = family === 'block' || family.startsWith('class') ? written : lineBreaks ? spelled.replace('\r', '\n') : spelled.replace(/[\n\r]/, ' ')
      expect(typed(parsed.value.body)).toBe(value)
      const output = serializeMermaid(parsed.value)
      expect(CONTROL.test(output)).toBe(false)
      const reread = parseMermaid(output)
      if (!reread.ok) throw new Error(JSON.stringify(reread.error))
      expect(typed(reread.value.body)).toBe(value)
      expect(verifyMermaid(text).ok).toBe(true)
    })
  }
})

// The writers' one rule: a typed value that holds a raw control is written
// with the control as its numeric reference, and reads back the same, in
// Block as in every other family; Block's typed label, which is authored
// text, holds the control as that reference.
describe('a raw control in a typed value is written as its reference', () => {
  const CONTROL = /[\u0001-\u0008\u000b\u000c\u000e-\u001f\u007f]/
  const CASES: Array<[family: string, source: string, typed: (body: any) => string, value: string]> = [
    ['block', 'block-beta\n  A["alpha\u0007omega"]', body => body.root.children[0].label, 'alpha&#7;omega'],
    ['class', 'classDiagram\n  class A["alpha\u0007omega"]', body => body.classes[0].label, 'alpha&#7;omega'],
    ['quadrant', 'quadrantChart\n  "alpha\u0007omega": [0.3, 0.6]', body => body.points[0].label, 'alpha\u0007omega'],
    ['radar', 'radar-beta\n  axis a["alpha\u0007omega"], b\n  curve c{1, 2}', body => body.axes[0].label, 'alpha\u0007omega'],
    ['requirement', 'requirementDiagram\n  element "alpha\u0007omega" {\n  }', body => body.elements[0].name, 'alpha\u0007omega'],
    ['er', 'erDiagram\n  A["alpha\u0007omega"]', body => body.entities.find((entity: { id: string }) => entity.id === 'A').label, 'alpha\u0007omega'],
  ]
  for (const [family, source, typed, value] of CASES) {
    it(family, () => {
      const parsed = parseMermaid(source)
      if (!parsed.ok) throw new Error(JSON.stringify(parsed.error))
      expect(typed(parsed.value.body)).toBe(value)
      const output = serializeMermaid(parsed.value)
      expect(CONTROL.test(output)).toBe(false)
      const reread = parseMermaid(output)
      if (!reread.ok) throw new Error(JSON.stringify(reread.error))
      expect(typed(reread.value.body)).toBe(value)
    })
  }
})

// Writers read back what they write, on the one rule of each writer: an ER
// name holding a reference stays quoted, a line or paragraph separator is
// written as its reference, and a text `&` is escaped wherever the
// characters written after it would read with it as a reference.
describe('written source reads back to the same body', () => {
  const CASES: Array<[name: string, source: string, typed: (body: any) => unknown]> = [
    ['er quoted relation end', 'erDiagram\n  "R&amp;D" ||--o{ B : x', body => body.relations[0].from],
    ['er quoted entity block', 'erDiagram\n  "Caf&eacute;" { string n }', body => body.entities[0].id],
    ['er & before a marker', 'erDiagram\n  A["x &\uFB02\u00B0y"]', body => body.entities[0].label],
    // Block's typed label holds its spelling, and a raw marker pair has
    // none Mermaid reads: the drawing shows the same text from the output.
    ['block & before a marker', 'block-beta\n  A["x &\uFB02\u00B0y"]', () => undefined],
    ['xychart & before a backslash', 'xychart-beta\n  x-axis ["Q1 &amp;\\n Q2", Q3]\n  bar [1, 2]', body => body.xAxis.categories[0]],
    // Mermaid reads no raw `;` in a Class relation label: a reference is
    // written as the numeric references of what it spells.
    ['class relation label named reference', 'classDiagram\n  A --> B : x&amp;y caf&eacute;', () => undefined],
    ['class relation label numeric reference', 'classDiagram\n  A --> B : x&#38;y #59;', body => body.relations[0].label],
    ['gantt title line separator', 'gantt\n  title a&#8232;b\n  dateFormat YYYY-MM-DD\n  section s\n  T :a1, 2026-01-01, 1d', body => body.title],
    ['gantt section paragraph separator', 'gantt\n  dateFormat YYYY-MM-DD\n  section s&#8233;t\n  T :a1, 2026-01-01, 1d', body => body.sections[0].name],
    // A note holds the text it shows; a control in it is written back as
    // its reference, as a control in a link target is.
    ['class note named reference', 'classDiagram\n  class A\n  note for A "Qcaf&eacute;Q"', body => body.notes[0].text],
    ['class note control', 'classDiagram\n  class A\n  note for A "q&#27;z"', body => body.notes[0].text],
    ['class note spelled break tag', 'classDiagram\n  class A\n  note for A "q&lt;br&gt;z"', body => body.notes[0].text],
    ['class link target tab', 'classDiagram\n  class A\n  link A "https://example.com/a&#9;b"', body => body.classes[0].link],
    // A `<br>` a reference spells, a `%%` and a line break are written as
    // references, so none reads back as a line break or a comment.
    ['quadrant spelled break tag', 'quadrantChart\n  title t&lt;br&gt;u\n  x-axis "a&lt;br&gt;b" --> c\n  quadrant-1 "q&lt;br&gt;r"\n  "q&lt;br&gt;z": [0.3, 0.6]', body => body],
    ['radar spelled break tag', 'radar-beta\n  title r&lt;br&gt;s\n  axis a["q&lt;br&gt;z"], b\n  curve c["k&lt;br&gt;m"]{1, 2}', body => body],
    ['radar title percent signs', 'radar-beta\n  title 50&#37;&#37; off\n  axis a, b\n  curve c{1, 2}', body => body.title],
    ['radar axis directive opener', 'radar-beta\n  axis a["q&#37;&#37;{z"], b\n  curve c{1, 2}', body => body.axes[0].label],
    ['requirement line break before percent signs', 'requirementDiagram\n  requirement r {\n    text: "q&#10;&#37;&#37; z"\n  }', body => body.requirements[0].text],
    // A space beside a line break is written as its reference, as is the
    // `\` of a text `\n`: Mermaid drops the one and reads the other as a
    // line break.
    ['quadrant title space before a line break', 'quadrantChart\n  title q &#10;z\n  "p": [0.3, 0.6]', body => body.title],
    ['radar title space after a line break', 'radar-beta\n  title q&#10; z\n  axis a, b\n  curve c{1, 2}', body => body.title],
    ['quadrant point spelled backslash n', 'quadrantChart\n  title t&#92;nu\n  "q&#92;nz": [0.3, 0.6]', body => body],
    ['radar title spelled backslash n', 'radar-beta\n  title t&#92;nu\n  axis a, b\n  curve c{1, 2}', body => body.title],
    // The terminal reads quoted Quadrant text as the drawing does, spaces
    // and tabs beside a line break included.
    ['quadrant point tab after a line break', 'quadrantChart\n  "q&#10;&Tab;z": [0.3, 0.6]', body => body.points[0].text],
    ['quadrant point spaces beside a line break', 'quadrantChart\n  "q &#10; z": [0.3, 0.6]', body => body.points[0].text],
    ['quadrant axis space after a line break', 'quadrantChart\n  x-axis "q&#10; z" --> b', body => body.xAxis],
    // A Quadrant title owns the rest of its line, a `%%` included.
    ['quadrant title percent signs after a line break', 'quadrantChart\n  title a&#10;%% b\n  "p": [0.3, 0.6]', body => body.title],
    ['quadrant title percent signs', 'quadrantChart\n  title a %% b\n  "p": [0.3, 0.6]', body => body.title],
    // A relation label holds the text it shows, as a note does.
    ['class relation label shown text', 'classDiagram\n  A --> B : uses &lt;T&gt;', body => body.relations[0].label],
    // The white space the reader trims from a relation label's edges, and a
    // control, are written as references.
    ...['&nbsp;x', 'x&#160;', '&#9;x', '&#x2003;x&#x3000;', '&#xFEFF;x', 'a&#11;b'].map((label): [string, string, (body: any) => unknown] => [`class relation label ${label}`, `classDiagram\n  A --> B : ${label}`, body => body.relations[0].label]),
    // Block writes a text `&` before `%` or a backtick as `#amp;`.
    ['block & before percent', 'block-beta\n  A["&%-"]', body => body.root.children[0].label],
    ['block & before backtick', 'block-beta\n  A["a&`b"]', body => body.root.children[0].label],
    ['block marker-shaped text', 'block-beta\n  A["x\uFB02\u00B0\u00B065\u00B6\u00DFy"]', body => body.root.children[0].label],
    // A marker-shaped point past U+10FFFF is text too, and nothing throws.
    ['class note code before marker-shaped text', 'classDiagram\n  class A\n  note "#64258;\u00A4110000\u00B6\u00DF"', body => body.notes[0].text],
    // A State label holds its references as written, and the drawing reads
    // them; where a `;` would end the text, one is written as the entity
    // codes of what it spells, which draw the same.
    ...['R&amp;D', 'a &lt; b', 'q&amp;#64258;z', 'R&#38;D', 'caf&eacute;'].map((label): [string, string, (body: any) => unknown] => [`state transition label ${label}`, `stateDiagram-v2\n  A --> B : ${label}`, () => undefined]),
    // Timeline reads and writes an accessibility value by its text's rule.
    ...['R&amp;D', 'x&#35;y', 'x#35;65;y', 'caf&eacute;', '&#x2003;x&#x2003;', 'x\uFB02\u00A441\u00B6\u00DFy'].map((value): [string, string, (body: any) => unknown] => [`timeline accessibility ${value}`, `timeline\n  accTitle: ${value}\n  accDescr {\n    ${value}\n    two\n  }\n  2025 : e`, body => [body.accessibilityTitle, body.accessibilityDescription]]),
    ['timeline title and event edge spaces', 'timeline\n  title &#x2003;T&#32;\n  2025 : &#32;e&#x2003;', body => [body.title, body.sections[0].periods[0].events[0].text]],
    // A quote a reference spells in a State description is written so the
    // quoted name reads it.
    ['state description quote references', 'stateDiagram-v2\n  A : say &#34;hi&#34;\n  B : say &quot;hi&quot;', body => body.states.map((state: any) => state.label)],
    // A transition label's references are read once; one the label cannot
    // hold is written as the entity codes of what it spells, which read back
    // to the same shown text (the sidecar keeps each spelling as written).
    ['state transition references', 'stateDiagram-v2\n  A --> B : x&#60;br/&#62;y\n  B --> C : x&#92;ny\n  C --> D : &#32;x\n  D --> E : q&#58;z\n  E --> F : R&amp;D\n  F --> G : x&amp;:\n  G --> H : caf&eacute;', body => JSON.parse(JSON.stringify(body, (key, value) => key === 'labelContent' ? undefined : value))],
    // A control a State reference or code spells is held, drawn as every
    // family draws one, and written as a reference.
    ['state control references', 'stateDiagram-v2\n  A --> B : a&#9;b&#127;c #7; d\n  state "a&#10;b" as C\n  note left of C\n    a&#10;b&#13;c\n  end note', body => JSON.parse(JSON.stringify(body, (key, value) => key === 'labelContent' || key === 'textContent' ? undefined : value))],
    // A control a reference spells is written as a reference by each
    // family's label writer, never raw.
    ['label writer control references', 'sequenceDiagram\n  participant C as c&#127;d\n  A->>B: a&#7;b\n  Note over A: n&#27;o', body => body],
    ['treemap control references', 'treemap-beta\n  "a&#7;b": 1', body => body],
    ['treeView control references', 'treeView-beta\n  a&#7;b', body => body],
    ['mindmap control references', 'mindmap\n  root((r&#7;s))\n    a[a&#7;b]', body => body],
    ['ishikawa control and edge references', 'ishikawa-beta\n  &#32;E\n    a&#7;b\n    x&#32;', body => body],
    // A `#` a reference spells begins no entity code: `x&#35;59&#59;y` is
    // `x#59;y`. (In `x&#35;59;y` the second `;` is written raw, which ends
    // these statements, as in `x;y`.)
    ...(['classDiagram\n  A --> B : V', 'sequenceDiagram\n  A->>B: V', 'journey\n  section s\n    V: 5: Me'].map(form => [`reference beside a code: ${form.split('\n')[0]}`, form.replace('V', 'x&#35;59&#59;y'), (body: any) => JSON.parse(JSON.stringify(body, (key, value) => key === 'labelContent' || key === 'textContent' ? undefined : value))] as [string, string, (body: any) => unknown])),
    // An unbracketed Mindmap node holding a reference is the node its
    // reading names, and its written token names it again.
    ['mindmap unbracketed references', 'mindmap\n  root\n    q&comma;z\n    Caf&eacute;\n    &copy; 2026\n    a&amp;b\n    c&#44;d', body => body],
    // A line break or a backslash a Sequence reference spells is text in
    // its field, never the end of its statement or the start of a `\n`.
    ['sequence line-break references', 'sequenceDiagram\n  participant A as a&#10;b\n  participant B as c&#13;&#10;d\n  loop e&#x0A;f\n    A->>B: q&#10;z\n  end\n  Note over A: g&#13;h', body => body],
    // A Class note holds its line break as `<br>`, and a `\n` the drawing
    // reads as one too; a text `\n` is written with its `\` as a reference.
    ['class note escaped line break', 'classDiagram\n  class A\n  note for A "q \\n z"', body => body.notes[0].text],
    // Authored marker-shaped text is text, in the written source too.
    ['sequence marker-shaped text', 'sequenceDiagram\n  A->>B: x\uFB02\u00B0\u00B065\u00B6\u00DFy', body => body.messages[0].text],
  ]
  for (const [name, source, typed] of CASES) {
    it(name, () => {
      const parsed = parseMermaid(source)
      if (!parsed.ok) throw new Error(JSON.stringify(parsed.error))
      expect(parsed.value.body.kind).not.toBe('opaque')
      const output = serializeMermaid(parsed.value)
      // No separator and no control but a line break or tab is written raw.
      expect(/[\u2028\u2029\0-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(output)).toBe(false)
      const reread = parseMermaid(output)
      if (!reread.ok) throw new Error(JSON.stringify(reread.error))
      expect(typed(reread.value.body)).toEqual(typed(parsed.value.body))
      expect(serializeMermaid(reread.value)).toBe(output)
      // The writer writes the comment lines the source holds, and no other.
      const comments = (text: string) => text.split('\n').map(line => line.trim()).filter(line => line.startsWith('%%'))
      expect(comments(output)).toEqual(comments(source))
      expect(renderMermaidASCIIWithReceipt(output).text).toBe(renderMermaidASCIIWithReceipt(source).text)
      expect(verifyMermaid(output).warnings.filter(warning => warning.code === 'UNSUPPORTED_SYNTAX' || warning.code === 'RENDER_FAILED')).toEqual([])
      expect(verifyMermaid(source).warnings.filter(warning => warning.code === 'CONTENT_DROPPED_ON_ROUNDTRIP')).toEqual([])
    })
  }

  // Mermaid reads `accDescr{` anywhere in a line as an accessibility line, so
  // a node named accDescr with a brace shape is written `accDescr@{ shape: … }`.
  it('a node an edit names accDescr is written in a form pinned Mermaid reads', async () => {
    const written: string[] = []
    for (const [source, parent] of [['flowchart LR\n  B', undefined], ['flowchart LR\n  subgraph S\n    B\n  end', 'S'], ['swimlane-beta\n  subgraph S\n    B\n  end', 'S']] as const) {
      for (const shape of ['diamond', 'hexagon'] as const) {
        const result = applyOps({ source, ops: [{ kind: 'add_node', id: 'accDescr', label: 'x', shape, ...(parent ? { parent } : {}) }, { kind: 'add_edge', from: 'B', to: 'accDescr' }] })
        if (!result.ok) throw new Error(JSON.stringify(result))
        expect(verifyMermaid(result.source).warnings.filter(warning => warning.code === 'UNSUPPORTED_SYNTAX')).toEqual([])
        written.push(result.source)
      }
    }
    const upstream = startUpstreamMermaid()
    try {
      for (const output of written) expect({ output, accepted: await upstream.accepts(output) }).toEqual({ output, accepted: true })
    } finally { upstream.close() }
  })

  // Pinned Mermaid reads a Sequence line break a reference spells as text:
  // the writer keeps it in its statement.
  it('a Sequence line break a reference spells is written in a form pinned Mermaid reads', async () => {
    const written: string[] = []
    for (const field of ['A->>B: q&#10;z', 'Note over A: q&#13;&#10;z', 'participant A as q&#10;z', 'loop q&#10;z\n    A->>B: m\n  end', 'title q&#10;z\n  A->>B: m']) {
      const parsed = parseMermaid(`sequenceDiagram\n  ${field}`)
      if (!parsed.ok) throw new Error(JSON.stringify(parsed.error))
      written.push(serializeMermaid(parsed.value))
    }
    const upstream = startUpstreamMermaid()
    try {
      for (const output of written) expect({ output, accepted: await upstream.accepts(output) }).toEqual({ output, accepted: true })
    } finally { upstream.close() }
  })

  // A typed Class relation label is the text it shows: a `\n` or `<br>` in
  // it is text, as in a typed note, and is written so it reads back so.
  it('a typed Class relation label reads back as typed', () => {
    for (const label of ['q\\nz', 'q \\nz', 'q<br>z', 'q<BR/>z']) {
      const result = applyOps({ source: 'classDiagram\n  class A\n  class B', ops: [{ kind: 'add_relation', from: 'A', to: 'B', relKind: 'association', label }] })
      if (!result.ok) throw new Error(JSON.stringify(result))
      const reread = parseMermaid(result.source)
      if (!reread.ok || reread.value.body.kind !== 'class') throw new Error(result.source)
      expect({ label, read: reread.value.body.relations[0]!.label }).toEqual({ label, read: label })
      const drawn = [...renderMermaidSVGWithReceipt(result.source).svg.matchAll(/<text[^>]*>([\s\S]*?)<\/text>/g)].map(match => decodeXML(match[1]!))
      expect(drawn).toContain(label)
    }
  })

  // State text has one meaning: its references and entity codes are read
  // once, into the text shown, by the drawing, the typed body and its facts
  // alike. A label edited to its own text draws as before, and a reference
  // State has no text for is refused on every surface, never thrown.
  it('State text reads once, the same on every surface', () => {
    const drawn = (source: string) => [...renderMermaidSVGWithReceipt(source).svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)].map(match => decodeXML(match[1]!.replace(/<[^>]*>/g, '')))
    for (const [label, shown] of [['p#38;amp;q', 'p&amp;q'], ['x&#35;65;y', 'x#65;y'], ['x&#35;59;y', 'x#59;y'], ['R&amp;D', 'R&D'], ['caf&eacute;', 'caf\u00E9']]) {
      const source = `stateDiagram-v2\n  A --> B : ${label}\n  A : ${label}\n  note "${label}" as N1`
      const parsed = parseMermaid(source)
      if (!parsed.ok || parsed.value.body.kind !== 'state') throw new Error(source)
      expect({ label, drawn: drawn(source).filter(text => text === shown).length }).toEqual({ label, drawn: 3 })
      expect({ label, facts: describeMermaidFacts(parsed.value).filter(fact => fact.endsWith(` : ${shown}`)).length }).toEqual({ label, facts: 3 })
      const body = parsed.value.body
      const edited = applyOps({ source, ops: [
        { kind: 'set_transition_label', index: 0, label: body.transitions[0]!.label! },
        { kind: 'set_state_label', id: 'A', label: body.states.find(state => state.id === 'A')!.label! },
      ] })
      if (!edited.ok) throw new Error(JSON.stringify(edited))
      expect({ label, drawn: drawn(edited.source) }).toEqual({ label, drawn: drawn(source) })
    }
    // A control a reference or code spells is drawn as every family draws
    // one: a tab as a space, a line break as one, another control as `?`.
    const lines = (source: string) => [...renderMermaidSVGWithReceipt(source).svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)].map(match => [...match[1]!.matchAll(/<tspan\b[^>]*>([^<]*)<\/tspan>/g)].map(span => decodeXML(span[1]!)).join('|') || decodeXML(match[1]!))
    for (const [form, shown] of [['A --> B : a&#9;b&#127;c', 'a b?c'], ['A --> B : a #9;b#7;c', 'a  b?c'], ['A : a&#27;b', 'a?b'], ['state "a&#10;b" as A', 'a|b'], ['note "a&#13;b" as N1', 'a|b'], ['A\n  note left of A\n    a&#10;b\n  end note', 'a|b'], ['A --> B; accTitle: R&amp;D&#10;Z', 'R&D|Z']] as const) {
      const source = `stateDiagram-v2\n  ${form}`
      const edited = applyOps({ source, ops: [{ kind: 'add_state', id: 'Z' }] })
      if (!edited.ok) throw new Error(JSON.stringify(edited))
      expect({ source, parsed: parseMermaid(source).ok, verified: verifyMermaid(source).ok, drawn: lines(source).includes(shown), edited: lines(edited.source).includes(shown) }).toEqual({ source, parsed: true, verified: true, drawn: true, edited: true })
    }
  })

  // Architecture and Packet read the authored text on every surface, each
  // reference once: what one spells is no escape or tag, and a line break it
  // spells breaks, as every family draws one.
  it('Architecture and Packet text reads each reference once', () => {
    const drawn = (source: string) => [...renderMermaidSVGWithReceipt(source).svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)].map(match => decodeXML(match[1]!.replace(/<\/?tspan\b[^>]*>/g, '|').replace(/<[^>]*>/g, '')))
    for (const [source, shown, terminal] of [
      ['architecture-beta\n  service a(server)[x&#92;ny]\n  service b(disk)[caf&eacute;]', ['x\\ny', '|café|'], ['x\\ny', 'café']],
      ['architecture-beta\n  group g(cloud)[R&#38;D]\n  service a(server)[q&#10;z] in g', ['R&D', '|q||z|'], ['R&D', 'q ']],
      ['packet-beta\n  0-7: "x&#92;ny"\n  8-15: "a&lt;b&gt;B&lt;/b&gt;"\n  16-23: "q&#10;z"', ['x\\ny', 'a<b>B</b>', '|q||z|'], ['x\\ny', 'a<b>B</b>']],
    ] as const) {
      const texts = drawn(source)
      for (const text of shown) expect({ source, text, drawn: texts.includes(text) }).toEqual({ source, text, drawn: true })
      const ascii = renderMermaidASCIIWithReceipt(source).text
      for (const text of terminal) expect({ source, text, terminal: ascii.includes(text) }).toEqual({ source, text, terminal: true })
      const parsed = parseMermaid(source)
      if (parsed.ok) expect(serializeMermaid(parsed.value)).toContain(source.includes('x&#92;ny') ? 'x&#92;ny' : 'q&#10;z')
    }
  })

  // A reference is one unit of a State name: its `;` separates nothing, and
  // the name shows it read. One standing for syntax is refused, naming it.
  it('a State name holds a reference whole', () => {
    const drawn = (source: string) => [...renderMermaidSVGWithReceipt(source).svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)].map(match => decodeXML(match[1]!.replace(/<[^>]*>/g, '')))
    for (const [source, id, shown] of [['stateDiagram-v2\n  A&amp;B --> C', 'A&amp;B', 'A&B'], ['stateDiagram-v2\n  [*] --> A&#35;1', 'A&#35;1', 'A#1']] as const) {
      const parsed = parseMermaid(source)
      if (!parsed.ok || parsed.value.body.kind !== 'state') throw new Error(source)
      expect(parsed.value.body.states.map(state => state.id)).toEqual(id === 'A&amp;B' ? [id, 'C'] : [id])
      expect(drawn(source)).toContain(shown)
      expect(describeMermaidFacts(parsed.value)).toContain(`state ${id} : ${shown}`)
      expect(verifyMermaid(source).warnings.map(warning => warning.code)).toEqual([])
      expect(serializeMermaid(parsed.value)).toContain(id)
    }
    for (const source of ['stateDiagram-v2\n  state c &lt;&lt;choice&gt;&gt;', 'stateDiagram-v2\n  state fork_state &lt;&lt;fork&gt;&gt;']) {
      const parsed = parseMermaid(source)
      expect(parsed.ok ? [] : parsed.error.map(error => error.message)).toEqual([expect.stringContaining('Character reference &lt; on line 2')])
      expect(() => renderMermaidSVGWithReceipt(source)).toThrow('Character reference &lt;')
    }
  })

  // A transition label is read once, and its sidecar keeps the spelling as
  // written; the drawing reads a label the same whether or not another line
  // needs the decoded reading.
  // Admission reads accessibility text once, as the drawing's <title> and
  // <desc> show it: the typed meta holds that text in every family, facts
  // state it, and the writer spells it back. A fact writes a line break as
  // `\n` and a backslash as `\\`, so a text `\n` is told apart.
  it.each([
    ['flowchart LR\n  accTitle: a#35;b &amp; c&#92;n\n  accDescr: d&#10;e\n  A', 'a#b & c\\n', 'd\ne'],
    ['stateDiagram-v2\n  accTitle: q x#59;y caf&eacute;\n  A', 'q x;y café', undefined],
    ['pie\n  accTitle: x&#35;59;y\n  "a": 1', 'x#59;y', undefined],
    ['pie\n  accTitle: A %% note\n  accDescr {\n    B %%{c\n  }\n  "a": 1', 'A %% note', 'B %%{c'],
    // Families whose reader holds the text read, and Radar, which read its
    // entity codes in neither: facts read no reference twice.
    ...[
      'kanban\n  T\n  a[x]', 'treemap-beta\n  T\n  "a": 1', 'sankey-beta\n  T\n  a,b,1', 'block-beta\n  T\n  a',
      'ishikawa-beta\n  T\n  P\n    c', 'treeView-beta\n  T\n  a', 'mindmap\n  T\n  root', 'timeline\n  T\n  2020 : x',
      'journey\n  T\n  section s\n    t: 5: Me', 'architecture-beta\n  T\n  service a(server)[A]', 'radar-beta\n  T\n  axis a, b, c\n  curve c{1,2,3}',
      'classDiagram\n  T\n  class A', 'sequenceDiagram\n  T\n  A->>B: x', 'erDiagram\n  T\n  A ||--o{ B : r', 'gantt\n  T\n  section s\n    t :a, 2024-01-01, 1d',
      'gitGraph\n  T\n  commit', 'quadrantChart\n  T\n  A: [0.3, 0.4]', 'xychart-beta\n  T\n  bar [1]', 'requirementDiagram\n  T\n  requirement r {\n  id: 1\n  }',
      'C4Context\n  T\n  Person(a, "A")', 'packet-beta\n  T\n  0-7: "a"',
    ].map(form => [form.replace('T', 'accTitle: x&#35;59;y caf&eacute; q#59;r a<br>b\n  accDescr: d&amp;e'), 'x#59;y café q;r a<br>b', 'd&e'] as const),
  ] as const)('accessibility text is held as drawn: %s', (source, title, descr) => {
    const parsed = parseMermaid(source)
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.error))
    expect(parsed.value.meta.accessibility).toEqual({ title, ...(descr === undefined ? {} : { descr }) })
    const reread = parseMermaid(serializeMermaid(parsed.value))
    expect(reread.ok && reread.value.meta.accessibility).toEqual(parsed.value.meta.accessibility)
    expect(reread.ok && reread.value.meta.bodyComments).toBeUndefined()
    const fact = (text: string) => text.replace(/\\/g, '\\\\').replace(/\n/g, '\\n')
    const facts = describeMermaidFacts(parsed.value)
    expect(facts).toContain(`accessibility title ${fact(title)}`)
    if (descr) expect(facts).toContain(`accessibility descr ${fact(descr)}`)
    const svg = renderMermaidSVGWithReceipt(source).svg
    expect(decodeXML(svg.match(/<title[^>]*>([^<]*)<\/title>/)![1]!)).toBe(title)
    if (descr) expect(decodeXML(svg.match(/<desc[^>]*>([^<]*)<\/desc>/)![1]!)).toBe(descr)
  })

  // A fact tells a line break from a text `\n`, and a Pie title is stated
  // as drawn.
  it.each([
    ['stateDiagram-v2\n  A --> B : x&#92;ny\n  B --> C : p&#10;q', ['edge A -> B : x\\\\ny', 'edge B -> C : p\\nq']],
    ['pie title R&#38;D&#10;x\n  "a": 1', ['title R&D\\nx']],
    // Architecture and Packet text is stated as drawn, each reference read.
    ['architecture-beta\n  title R&amp;D\n  group g(cloud)[G&amp;H]\n  service a(server)[A&#35;59;c] in g\n  service b(disk)[B]\n  a:R -[e&amp;f]- L:b', ['title R&D', 'group g : G&H', 'service a : A#59;c', 'edge a:R -- b:L : e&f']],
    ['packet-beta\n  title P&amp;Q\n  0-7: "a&amp;b&#10;c"', ['title "P&Q"', 'field#0 0-7 : "a&b\\nc"']],
    // A control shows as the drawing shows it, never raw.
    ['erDiagram\n  accTitle: t&#7;u\n  accDescr: d&#7;e\n  A ||--o{ B : "r&#7;s"', ['accessibility title t?u', 'accessibility descr d?e', 'relation A one-only -- zero-or-many B : r?s']],
  ] as const)('facts tell a line break from a text backslash: %j', (source, expected) => {
    const parsed = parseMermaid(source)
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.error))
    expect(describeMermaidFacts(parsed.value)).toEqual(expect.arrayContaining([...expected]))
  })

  // A JSON fact is JSON written once: it parses back to the typed record,
  // quotes, line breaks and backslashes included (usecase.md#7 and #23).
  it('JSON facts parse back to the typed records', () => {
    const parsed = parseMermaid('usecase-beta\nactor R("`*R*`")\nF("`**F**\nwith a line break`")\nQuoted("Show #quot;quoted#quot; text a&#92;nb")\nR --> F\nR --> Quoted')
    if (!parsed.ok || parsed.value.body.kind !== 'usecase') throw new Error(JSON.stringify(parsed.ok || parsed.error))
    const facts = describeMermaidFacts(parsed.value)
    for (const node of parsed.value.body.nodes) {
      const prefix = `${node.kind} ${node.id} `
      expect(JSON.parse(facts.find(fact => fact.startsWith(prefix))!.slice(prefix.length))).toEqual(JSON.parse(JSON.stringify(node)))
    }
    expect(parsed.value.body.nodes.map(node => node.label)).toEqual(['*R*', '**F**\nwith a line break', 'Show "quoted" text a\\nb'])
  })

  it('a State label is read once, as written', () => {
    const parsed = parseMermaid('stateDiagram-v2\n  A --> B : x &amp; y')
    if (!parsed.ok || parsed.value.body.kind !== 'state') throw new Error('state')
    expect(parsed.value.body.transitions[0]!.labelContent?.authored).toBe('x &amp; y')
    const drawn = (source: string) => [...renderMermaidSVGWithReceipt(source).svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)].map(match => decodeXML(match[1]!.replace(/<[^>]*>/g, '')))
    expect(drawn('stateDiagram-v2\n  A --> B : x &#35;59; y\n  C --&gt; D')).toContain('x #59; y')
    expect(drawn('stateDiagram-v2\n  A --> B : x &#35;59; y')).toContain('x #59; y')
  })

  // A Journey edit is refused, never thrown, where its written source would
  // not read back; an accessibility value it leaves is kept as read.
  it('an edit keeps accessibility values as read, and refuses without throwing', () => {
    for (const source of ['journey\n  section s\n    t: 5: Me', 'journey\n  accTitle: a&#10;b\n  section s\n    t: 5: Me', 'journey\n  accDescr: &#9;x\n  section s\n    t: 5: Me']) {
      for (const op of [{ kind: 'set_accessibility_title', title: 'a\nb' }, { kind: 'set_accessibility_title', title: 'q<br>z' }, { kind: 'set_title', title: 'T' }] as const) {
        expect(() => applyOps({ source, ops: [op] })).not.toThrow()
      }
    }
    const accessible = (source: string) => [...renderMermaidSVGWithReceipt(source).svg.matchAll(/<(title|desc)\b[^>]*>([\s\S]*?)<\/\1>/g)].map(match => decodeXML(match[2]!))
    for (const family of ['journey\n  section s\n    t: 5: Me', 'treemap-beta\n  "a": 1', 'timeline\n  2025 : e']) {
      const source = family.replace('\n', '\n  accTitle: &#x2003;a&#x2003;\n  accDescr: a&#10;b\n')
      const edited = applyOps({ source, ops: [{ kind: 'set_title', title: 'T' }] })
      if (!edited.ok) throw new Error(JSON.stringify(edited))
      expect({ family, accessible: accessible(edited.source) }).toEqual({ family, accessible: ['\u2003a\u2003', 'a\nb'] })
    }
  })

  // An edit writes a State transition label's references so that it draws
  // as parsed: the `;` of `&amp;` is no separator to ours, but would end the
  // label, or spell other text, if written raw or escaped alone.
  it('an edit keeps what a State transition label with references draws', () => {
    for (const label of ['R&amp;D', 'a &lt; b', 'q&amp;#64258;z', 'caf&eacute;']) {
      const source = `stateDiagram-v2\n  A --> B : ${label}`
      const result = applyOps({ source, ops: [{ kind: 'add_state', id: 'Z' }] })
      if (!result.ok) throw new Error(JSON.stringify(result))
      expect({ label, drawn: renderMermaidASCIIWithReceipt(result.source).text }).toEqual({ label, drawn: renderMermaidASCIIWithReceipt(`${source}\n  Z`).text })
      expect(verifyMermaid(result.source).warnings).toEqual([])
    }
  })

  // A writer writes a character its field would read as syntax (a line
  // break, a `%%` that opens a comment or a directive, a `<br>` tag) as its
  // reference, so pinned Mermaid reads what it reads in the source.
  it('pinned Mermaid reads what the writers write where it reads the source', async () => {
    const sources = CASES.map(([, source]) => source).filter(source => /&#37;&#37;|&lt;br&gt;/.test(source))
    const upstream = startUpstreamMermaid()
    try {
      for (const source of sources) {
        const parsed = parseMermaid(source)
        if (!parsed.ok) throw new Error(JSON.stringify(parsed.error))
        const output = serializeMermaid(parsed.value)
        expect({ source, accepted: await upstream.accepts(source) }).toEqual({ source, accepted: true })
        expect({ output, accepted: await upstream.accepts(output) }).toEqual({ output, accepted: true })
      }
    } finally { upstream.close() }
  })
})
