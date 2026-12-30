// Subgraph `direction` support (TODO.md BUILD-12).
//
// Mermaid itself ignores `direction` inside a subgraph whenever any inner
// node links outward (mermaid-js/mermaid#2509, #6438). Our ELK SEPARATE
// hierarchy handling and the ASCII grid layout both honor it, except for a
// crossed subgraph whose members are not linked to each other, which follows
// its parent (src/flowchart/subgraph-direction.ts, docs/project/divergences.md).
// These tests pin both with geometry assertions so layout work cannot
// silently regress them.

import { describe, test, expect } from 'bun:test'
import { parseRegisteredMermaid as parseMermaid, layoutMermaid, serializeMermaid, verifyMermaid } from '../agent/index.ts'
import { renderMermaidASCII, renderMermaidASCIIWithReceipt } from '../index.ts'
import { terminalDocumentOf } from '../ascii/terminal-document.ts'
import { assessLayout, hardViolations, onShapeOutline } from '../layout-rubric.ts'
import { parseMermaid as parseGraph } from '../parser.ts'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderMermaidASCIIWithMeta } from '../ascii/meta.ts'
import { flowchartLayoutGraph, resolvedSubgraphDirections } from '../flowchart/subgraph-direction.ts'
import { detectGroupArrangement } from '../../eval/ugly-detector/detect.ts'
import { extractOfficialCorpus } from '../../eval/shared/official-fences.ts'
import { samples } from '../../scripts/site/samples-data.ts'
import { graphLayout } from './helpers/placed-routes.ts'

function layoutOf(source: string) {
  const r = parseMermaid(source)
  if (!r.ok) throw new Error('parse failed: ' + JSON.stringify(r.error))
  return layoutMermaid(r.value)
}

function node(layout: ReturnType<typeof layoutOf>, id: string) {
  const n = layout.nodes.find(n => n.id === id)
  if (!n) throw new Error(`node ${id} missing from layout`)
  return n
}

const LR_INSIDE_TD = `flowchart TD
  Start --> Pipeline
  subgraph Pipeline
    direction LR
    Fetch --> Parse --> Transform --> Store
  end
  Pipeline --> Done
`

describe('subgraph direction override (SVG/ELK layout geometry)', () => {
  test('direction LR inside a TD flowchart lays the inner chain out horizontally', () => {
    const layout = layoutOf(LR_INSIDE_TD)
    const chain = ['Fetch', 'Parse', 'Transform', 'Store'].map(id => node(layout, id))
    for (let i = 1; i < chain.length; i++) {
      expect(chain[i]!.x).toBeGreaterThan(chain[i - 1]!.x)
      // Same rank row: vertical centers stay aligned.
      expect(Math.abs(chain[i]!.y - chain[i - 1]!.y)).toBeLessThan(2)
    }
    // The outer flow stays TD.
    expect(node(layout, 'Done').y).toBeGreaterThan(node(layout, 'Start').y)
  })

  test('direction TB inside an LR flowchart survives an external link to an inner node (mermaid#2509 case)', () => {
    const layout = layoutOf(`flowchart LR
  subgraph subgraph2
    direction TB
    top2[top] --> bottom2[bottom]
  end
  outside ---> top2
`)
    const top = node(layout, 'top2')
    const bottom = node(layout, 'bottom2')
    // TB inside: bottom strictly below top, roughly same column.
    expect(bottom.y).toBeGreaterThan(top.y + top.h / 2)
    expect(Math.abs(bottom.x - top.x)).toBeLessThan(top.w)
    // Outer LR: outside sits to the left of the subgraph contents.
    expect(node(layout, 'outside').x).toBeLessThan(top.x)
  })

  test.each([false, true])('nested same-root cross-hierarchy edges extract in absolute coordinates (direction override: %p)', withOverride => {
    const source = `graph LR
X
subgraph outer
    A
    subgraph inner
        ${withOverride ? 'direction TB' : ''}
        B --> C
    end
    A --> B
end
X --> A
C --> Y
Y`
    const graph = parseGraph(source)
    const positioned = graphLayout(source).layout.positioned
    expect(positioned.edges.map(edge => [edge.source, edge.target]).sort()).toEqual([['B', 'C'], ['A', 'B'], ['X', 'A'], ['C', 'Y']].sort())
    for (const edge of positioned.edges) {
      expect(onShapeOutline(positioned.nodes.find(node => node.id === edge.source)!, edge.points[0]!)).toBe(true)
      expect(onShapeOutline(positioned.nodes.find(node => node.id === edge.target)!, edge.points.at(-1)!)).toBe(true)
    }
    expect(hardViolations(assessLayout(graph, positioned))).toEqual([])
    if (!withOverride) {
      const a = positioned.nodes.find(n => n.id === 'A')!
      const b = positioned.nodes.find(n => n.id === 'B')!
      const ab = positioned.edges.find(e => e.source === 'A' && e.target === 'B')!
      expect(ab.points[0]!.x).toBeCloseTo(a.x + a.width, 1)
      expect(ab.points.at(-1)!.x).toBeCloseTo(b.x, 1)
    }
  })

  // frankenmermaid#14: an LR group in a TB chart, fed from above and feeding
  // below. Its crossing routes took the group's own flow faces (in on the
  // west, out on the east), side faces in the chart, so everything the group
  // fed started past its east side and the chart stepped right band by band.
  test('a group turned against its parent meets crossing routes on the parent\'s flow faces', () => {
    const layout = layoutOf(`flowchart TB
  O[Offer]
  subgraph CH[Channels]
    direction LR
    S[SMS] --> H[Call]
    E[Email]
  end
  O --> S
  O --> E
  S --> B[Booked]
  E --> B
  H --> D[Reached?]
`)
    const group = layout.groups.find(g => g.id === 'CH')!
    const inside = (p: readonly number[]) => p[0]! >= group.x - 0.5 && p[0]! <= group.x + group.w + 0.5 && p[1]! >= group.y - 0.5 && p[1]! <= group.y + group.h + 0.5
    // The face of the group's frame a route crosses, read from the member end.
    const face = (path: readonly (readonly number[])[]) => {
      const [x = 0, y = 0] = path[path.findIndex(p => !inside(p))]!
      return y > group.y + group.h ? 'S' : y < group.y ? 'N' : x > group.x + group.w ? 'E' : 'W'
    }
    const members = new Set(['S', 'H', 'E'])
    const crossing = layout.edges.filter(e => members.has(e.from) !== members.has(e.to))
    expect(crossing.map(e => `${e.from}-${e.to}`).sort()).toEqual(['E-B', 'H-D', 'O-E', 'O-S', 'S-B'])
    for (const edge of crossing) {
      const departs = members.has(edge.from), path = departs ? edge.path : [...edge.path].reverse()
      const member = node(layout, departs ? edge.from : edge.to)
      // Departures leave by the bottom, member and frame alike; arrivals enter by the top.
      expect(face(path)).toBe(departs ? 'S' : 'N')
      expect(path[0]![1]).toBeCloseTo(departs ? member.y + member.h : member.y, 1)
    }
    // What the group feeds lies under it, not past its far side.
    for (const id of ['B', 'D']) {
      const fed = node(layout, id)
      expect(fed.x).toBeLessThan(group.x + group.w)
      expect(fed.x + fed.w).toBeGreaterThan(group.x)
    }
  })

  // rs-renderer#152: a turned group's member orders its ports alone, and
  // ELK reads a west or south face's ports clockwise (bottom to top, right to
  // left). In edge order the far ends were seated against authored order, so
  // Page A's arrival ran below Page B's and the two crossed into one trunk.
  test.each([
    { face: 'west', source: `flowchart LR
  A[Page A]
  B[Page B]
  subgraph GW[Gateway]
    direction TB
    EDGE[Chat API] --> IDP[Identity]
  end
  A --> EDGE
  B --> EDGE`, first: 'A', second: 'B', axis: 'y' as const },
    { face: 'south', source: `flowchart TB
  subgraph G[Group]
    direction LR
    X[Source] --> Y[Other]
  end
  X --> P[Left]
  X --> Q[Right]`, first: 'P', second: 'Q', axis: 'x' as const },
  ])('routes on a turned member\'s $face face keep their far ends in authored order', ({ source, first, second, axis }) => {
    const layout = layoutOf(source)
    expect(node(layout, first)[axis]).toBeLessThan(node(layout, second)[axis])
  })

  // rs-renderer#152: exits from a turned group's member row left a rank
  // above the members (Memory's route to SQL Server rose past Agent Loop) and
  // crossed one another on their way to the face.
  test('routes leaving a turned group\'s member row leave beside their members and cross nothing', () => {
    const layout = layoutOf(`flowchart LR
  subgraph G[Gateway]
    direction TB
    L[Loop] --> A[Alpha] & B[Beta] & C[Gamma]
  end
  A --> X[Ex]
  B --> Y[Why]
  C --> Z[Zed]`)
    for (const [member, target] of [['A', 'X'], ['B', 'Y'], ['C', 'Z']] as const) {
      const route = layout.edges.find(edge => edge.from === member && edge.to === target)!.path
      expect(Math.min(...route.map(([, y]) => y))).toBeGreaterThanOrEqual(node(layout, member).y)
    }
    const segments = layout.edges.flatMap(edge => edge.path.slice(1).map((point, at) => ({ edge: edge.id, a: edge.path[at]!, b: point })))
    const crosses = (s: typeof segments[number], t: typeof segments[number]): boolean => {
      const [h, v] = s.a[1] === s.b[1] ? [s, t] : [t, s]
      if (h.a[1] !== h.b[1] || v.a[0] !== v.b[0]) return false
      return v.a[0] > Math.min(h.a[0], h.b[0]) && v.a[0] < Math.max(h.a[0], h.b[0]) && h.a[1] > Math.min(v.a[1], v.b[1]) && h.a[1] < Math.max(v.a[1], v.b[1])
    }
    expect(segments.flatMap((s, i) => segments.slice(i + 1).filter(t => t.edge !== s.edge && crosses(s, t)).map(t => `${s.edge} x ${t.edge}`))).toEqual([])
  })

  test('nested subgraph-id edges under direction overrides attach to the container', () => {
    const source = `flowchart LR
  X --> Pipeline
  subgraph Outer
    direction TB
    subgraph Pipeline
      Fetch --> Done
    end
  end`
    const graph = parseGraph(source)
    const positioned = graphLayout(source).layout.positioned
    expect(hardViolations(assessLayout(graph, positioned))).toEqual([])
    const edge = positioned.edges.find(e => e.source === 'X' && e.target === 'Pipeline')!
    expect(edge.points.length).toBeGreaterThanOrEqual(2)
    expect(edge.routeCertificate?.routeClass).toBe('container')
  })
})

describe('subgraph direction override (ASCII grid layout)', () => {
  test('direction LR inside a TD flowchart renders the inner chain on one row', () => {
    const out = renderMermaidASCII(LR_INSIDE_TD)
    const fetchRow = out.split('\n').findIndex(l => l.includes('Fetch'))
    expect(fetchRow).toBeGreaterThanOrEqual(0)
    const row = out.split('\n')[fetchRow]!
    for (const label of ['Parse', 'Transform', 'Store']) {
      expect(row).toContain(label)
    }
    expect(row.indexOf('Fetch')).toBeLessThan(row.indexOf('Parse'))
    expect(row.indexOf('Parse')).toBeLessThan(row.indexOf('Transform'))
    expect(row.indexOf('Transform')).toBeLessThan(row.indexOf('Store'))
  })

  test('container heading and member labels remain visible in 7-bit ASCII', () => {
    const out = renderMermaidASCII(LR_INSIDE_TD, { useAscii: true })
    expect(out.split('\n').filter(l => l.includes('Pipeline')).length).toBe(1)
    expect(out).toContain('Fetch')
    expect(out).toContain('Done')
    expect(out).toContain('+')
    expect(out).toMatch(/^[\x00-\x7f]*$/)
  })

  test('nested edges to a child subgraph id still do not create a phantom node box', () => {
    const out = renderMermaidASCII(`flowchart TD
  subgraph Outer
    Start --> Pipeline
    subgraph Pipeline
      Fetch --> Done
    end
  end`)
    expect(out.split('\n').filter(l => l.includes('Pipeline')).length).toBe(1)
    expect(out).toContain('Outer')
    expect(out).toContain('Start')
    expect(out).toContain('Done')
  })

  test('labeled and styled subgraph-id edges preserve labels and line styles', () => {
    const src = `flowchart LR
  A -.->|load| Cluster
  subgraph Cluster
    direction TB
    In --> Work --> Out
  end
  Cluster ==> Done`
    for (const useAscii of [false, true]) {
      const rendered = renderMermaidASCIIWithReceipt(src, { useAscii, paddingX: 12, colorMode: 'none' })
      const document = terminalDocumentOf(rendered)!, regions = document.regions()
      expect(rendered.text.split('\n').filter(line => line.includes('Cluster'))).toHaveLength(1)
      const frame = regions.find(region => region.kind === 'subgraph' && region.id === 'Cluster')!
      const incoming = regions.find(region => region.kind === 'edge' && region.from === 'A')!
      const outgoing = regions.find(region => region.kind === 'edge' && region.to === 'Done')!
      expect(incoming.to).toBe('Cluster'); expect(outgoing.from).toBe('Cluster')
      expect(incoming.projectedText).toBe('load')
      expect(incoming.authoredTextCells!.map(cell => cell.glyph).join('')).toBe('load')
      for (const cell of incoming.authoredTextCells!) expect(document.cell(cell.column, cell.row)?.glyph).toBe(cell.glyph)
      expect(incoming.ports!.find(port => port.end === 'end')).toMatchObject({ nodeId: 'Cluster', side: 'L', x: frame.canvasColStart })
      expect(outgoing.ports!.find(port => port.end === 'start')).toMatchObject({ nodeId: 'Cluster', side: 'R', x: frame.canvasColEnd - 1 })
      for (const [edge, style] of [[incoming, 'dashed'], [outgoing, 'heavy']] as const) {
        const owned = [...document.entries()].filter(([, , cell]) => cell.owners.some(owner => owner.kind === 'edge' && owner.id === edge.id))
        const shafts = owned.filter(([, , cell]) => cell.kind === 'stroke' && (cell.stroke?.mask === 10 || cell.stroke?.mask === 5))
        expect(shafts.length).toBeGreaterThan(0)
        for (const [, , cell] of shafts) expect(cell.stroke?.style).toBe(style)
        const end = edge.ports!.find(port => port.end === 'end')!
        const marker = document.cell(end.x - (end.markerOffset ?? 1), end.y)!
        expect(marker.kind).toBe('marker'); expect(marker.glyph).toBe(useAscii ? '>' : '►')
        expect(marker.owners.some(owner => owner.kind === 'edge' && owner.id === edge.id)).toBe(true)
      }
      expect(document.diagnostics).toEqual([])
    }
  })

  test('multiple inbound and outbound subgraph-id edges share the container without duplicate boxes', () => {
    const out = renderMermaidASCII(`flowchart TD
  A --> Cluster
  B --> Cluster
  subgraph Cluster
    direction LR
    In --> Work --> Out
  end
  Cluster --> Done
  Cluster --> Audit`)
    expect(out.split('\n').filter(l => l.includes('Cluster')).length).toBe(1)
    for (const label of ['A', 'B', 'In', 'Work', 'Out', 'Done', 'Audit']) {
      expect(out).toContain(label)
    }
  })
})

// A crossed subgraph whose members no link joins follows its parent's
// direction; every other authored direction is kept. `svg`/`terminal` say
// how the pair of members sits, along x (`row`) or along y (`column`).
// Neither is given where the direction does not show in the arrangement
// (unlinked members of an uncrossed subgraph), and `terminal` is left out
// where the terminal grid places members by its own rules: beside the member
// each one links from (mermaid#8066), or with no direction inherited into
// nested subgraphs.
describe('a crossed subgraph whose members are not linked follows its parent', () => {
  const cases: Array<{ name: string; source: string; pair: [string, string]; svg?: 'row' | 'column'; terminal?: 'row' | 'column'; follows: Array<[string, string]> }> = [
    {
      name: 'crossed, members not linked (pele#82): stacked in the parent\'s LR',
      source: `flowchart LR
  subgraph S["Sources"]
    direction TB
    s1
    s2
  end
  subgraph P["Processing"]
    direction TB
    p1
    p2
  end
  s1 --> p2
  s2 --> p1`,
      pair: ['s1', 's2'], svg: 'column', terminal: 'column', follows: [['S', 'LR'], ['P', 'LR']],
    },
    {
      name: 'crossed, members not linked (mermaid#8066): stacked beside the linked chain',
      source: `flowchart LR
  subgraph Branches
    dev --> uat --> main
  end
  subgraph Orgs
    direction TB
    org1([org1])
    org2([org2])
    org3([org3])
  end
  dev -.-> org1
  uat -.-> org2
  main -.-> org3`,
      pair: ['org1', 'org3'], svg: 'column', follows: [['Orgs', 'LR']],
    },
    {
      name: 'crossed, members not linked, in a TB parent: side by side in one rank',
      source: `flowchart TB
  subgraph S
    direction RL
    x
    y
    z
  end
  q --> x
  y --> r`,
      pair: ['x', 'z'], svg: 'row', follows: [['S', 'TB']],
    },
    {
      name: 'crossed, members joined by an invisible link (mermaid#6066): own LR kept',
      source: `flowchart TB
  subgraph Top
    direction LR
    t1 ~~~ t2
  end
  t1 --> m`,
      pair: ['t1', 't2'], svg: 'row', terminal: 'row', follows: [],
    },
    {
      name: 'crossed, members not linked, direction already the parent\'s: kept as written',
      source: `flowchart LR
  subgraph S
    direction LR
    s1
    s2
  end
  s1 --> o
  s2 --> o`,
      pair: ['s1', 's2'], svg: 'column', follows: [],
    },
    {
      name: 'not crossed: own TB kept',
      source: `flowchart LR
  subgraph S
    direction TB
    s1
    s2
  end
  x --> y`,
      pair: ['s1', 's2'], follows: [],
    },
    {
      name: 'a link to the subgraph id itself does not cross it: own TB kept',
      source: `flowchart LR
  subgraph S
    direction TB
    s1
    s2
  end
  x --> S`,
      pair: ['s1', 's2'], follows: [],
    },
    {
      name: 'nested: crossed through its child subgraphs, members not linked',
      source: `flowchart LR
  subgraph Outer
    direction TB
    subgraph I1
      a
    end
    subgraph I2
      b
    end
  end
  a --> o
  b --> o`,
      pair: ['a', 'b'], svg: 'column', terminal: 'column', follows: [['Outer', 'LR']],
    },
    {
      name: 'nested: members of two child subgraphs linked to each other, own TB kept',
      source: `flowchart LR
  subgraph Outer
    direction TB
    subgraph I1
      a
    end
    subgraph I2
      b
    end
  end
  a ~~~ b
  a --> o`,
      pair: ['a', 'b'], svg: 'column', follows: [],
    },
    {
      name: 'nested: a child that follows its parent takes the parent\'s own direction',
      source: `flowchart LR
  subgraph Outer
    direction TB
    x1 --> x2
    subgraph Inner
      direction LR
      i1
      i2
    end
  end
  x1 --> i1
  x1 --> i2`,
      pair: ['i1', 'i2'], svg: 'row', follows: [['Inner', 'TB']],
    },
  ]

  const along = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.abs(b.x - a.x) > Math.abs(b.y - a.y) ? 'row' : 'column'
  const DIRECTION = /^\s*direction \w+$/gm

  test.each(cases)('$name', ({ source, pair, svg, terminal, follows }) => {
    if (svg) {
      const layout = layoutOf(source)
      const [a, b] = pair.map(id => node(layout, id)).map(n => ({ x: n.x + n.w / 2, y: n.y + n.h / 2 }))
      expect(along(a!, b!)).toBe(svg)
    }
    if (terminal) {
      const lines = renderMermaidASCII(source).split('\n')
      const [a, b] = pair.map(label => {
        const word = new RegExp(`\\b${label}\\b`), y = lines.findIndex(line => word.test(line))
        return { x: lines[y]!.search(word), y }
      })
      expect(along(a!, b!)).toBe(terminal)
    }
    const parsed = parseMermaid(source)
    if (!parsed.ok) throw new Error('parse failed')
    const warnings = verifyMermaid(parsed.value).warnings.flatMap(w => w.code === 'UNSUPPORTED_SYNTAX' && w.syntax === 'flowchart_subgraph_direction_inherited' ? [w] : [])
    expect(warnings.map(w => w.node)).toEqual(follows.map(([id]) => id))
    for (const [index, [id, direction]] of follows.entries()) {
      expect(warnings[index]!.message).toContain(`Subgraph "${id}"`)
      expect(warnings[index]!.message).toContain(`follows its parent's direction ${direction}`)
      expect(warnings[index]!.message).toContain('not linked to each other')
      // The warning describes the arrangement the layout draws.
      if (svg) expect(warnings[index]!.message).toContain(svg === 'row' ? 'side by side in a row' : 'one above another in a column')
    }
    // The writer keeps every authored direction statement.
    expect(serializeMermaid(parsed.value).match(DIRECTION)).toHaveLength(source.match(DIRECTION)!.length)
  })
})

// The terminal lays a flowchart out on its own cell grid, but it reads the
// same resolved subgraph directions as the SVG layout
// (src/flowchart/subgraph-direction.ts), so each group's direct members are
// arranged alike in both: no pair is a row in one output and a column in the
// other, on one level in one and on different levels in the other, or
// ordered oppositely along the group's flow (detectGroupArrangement, the
// audit's `group-arrangement-disagrees`).
describe('the terminal arranges a group\'s members as the SVG layout does', () => {
  const fixture = (name: string) => readFileSync(join(import.meta.dir, '..', '..', 'eval', 'layout-compare', 'fixtures', name), 'utf8')
  const official = (id: string) => extractOfficialCorpus().find(fence => fence.id === id)!.source
  // `svg`: members in this order along an axis in the SVG layout. `follows`:
  // every member of the second subgraph after every member of the first
  // along an axis, in both outputs (a node id stands for the node). `levelGap`: a pre-existing level
  // disagreement in these groups, so levels are not compared for the case.
  const cases: Array<{ name: string; source: () => string; groups?: string[]; svg?: Array<{ axis: 'x' | 'y'; order: string[] }>; follows?: Array<{ axis: 'x' | 'y'; groups: [string, string] }>; levelGap?: string }> = [
    {
      name: 'official flowchart.md #99: the RL and BT subgraphs run against their parent, one after the other down TOP',
      source: () => official('flowchart:official-syntax/flowchart.md#99'),
      svg: [{ axis: 'x', order: ['f1', 'i1'] }, { axis: 'y', order: ['f2', 'i2'] }],
      follows: [{ axis: 'y', groups: ['B1', 'B2'] }],
    },
    {
      name: 'a nested subgraph without a direction inherits its directed parent\'s',
      source: () => 'flowchart LR\n  x --> P\n  subgraph P\n    direction TB\n    subgraph C\n      a --> b --> c\n    end\n  end',
      svg: [{ axis: 'y', order: ['a', 'b', 'c'] }],
    },
    {
      name: 'a nested subgraph inherits a reversed direction',
      source: () => 'flowchart TB\n  subgraph P\n    direction RL\n    subgraph C\n      a --> b\n    end\n    p --> q\n  end',
      svg: [{ axis: 'x', order: ['b', 'a'] }, { axis: 'x', order: ['q', 'p'] }],
    },
    {
      name: 'mermaid#7477 (TB): members no link touches form a column',
      source: () => fixture('mermaid-7477-tb.mmd'),
      svg: [{ axis: 'y', order: ['A', 'B', 'C', 'D'] }],
    },
    {
      name: 'mermaid#7477 (LR): members no link touches form a row',
      source: () => fixture('mermaid-7477-lr.mmd'),
      svg: [{ axis: 'x', order: ['A', 'B', 'C', 'D'] }],
    },
    {
      name: 'pele#104: a TB pair no link touches is a column',
      source: () => fixture('pele-104.mmd'),
      svg: [{ axis: 'y', order: ['a', 'b'] }],
    },
    {
      name: 'members no link touches line up against a reversed direction',
      source: () => 'flowchart LR\n  subgraph S\n    direction BT\n    a\n    b\n    c\n  end',
      svg: [{ axis: 'y', order: ['c', 'b', 'a'] }],
    },
    {
      name: 'mermaid#6337\'s LR SessionManager: child subgraphs no link touches form a row',
      source: () => 'flowchart TB\n  subgraph P\n    direction LR\n    subgraph A\n      a1\n    end\n    subgraph B\n      b1\n    end\n    subgraph C\n      c1\n    end\n  end',
      svg: [{ axis: 'x', order: ['a1', 'b1', 'c1'] }],
    },
    {
      name: 'mermaid#6337\'s TB ClientUI: members and child subgraphs no link touches form a column, in source order',
      source: () => 'flowchart LR\n  subgraph P\n    direction TB\n    x\n    subgraph C\n      c1\n    end\n    y\n  end',
      svg: [{ axis: 'y', order: ['x', 'c1', 'y'] }],
    },
    {
      name: 'child subgraphs no link touches line up against a reversed direction',
      source: () => 'flowchart LR\n  subgraph P\n    direction BT\n    subgraph A\n      a1\n    end\n    subgraph B\n      b1\n    end\n    c1\n  end',
      svg: [{ axis: 'y', order: ['c1', 'b1', 'a1'] }],
    },
    {
      name: 'mermaid#2793: a node declared before the node linking to it follows it',
      source: () => fixture('mermaid-2793.mmd'),
      svg: [{ axis: 'y', order: ['StartTransaction', 'updateUserProfile', 'Commit'] }],
    },
    {
      name: 'mermaid#5094: a container linked both ways keeps its members\' flow',
      source: () => fixture('mermaid-5094.mmd'),
    },
    {
      name: 'mermaid#8066: a subgraph linked from a sibling follows all of it, its unlinked members on one level',
      source: () => fixture('mermaid-8066.mmd'),
      svg: [{ axis: 'y', order: ['org1', 'org2', 'org3'] }],
      follows: [{ axis: 'x', groups: ['Branches', 'Orgs'] }],
    },
    {
      name: 'official flowchart.md #98: linked sibling subgraphs follow one another, a member no link enters included',
      source: () => official('flowchart:official-syntax/flowchart.md#98'),
      follows: [{ axis: 'y', groups: ['three', 'one'] }, { axis: 'y', groups: ['one', 'two'] }],
    },
    {
      name: 'mermaid#660: the earn group breaks its cycle at the link back to work, not at the link into receive wage',
      source: () => fixture('mermaid-660.mmd'),
      svg: [{ axis: 'x', order: ['Sa0', 'Sa1', 'Sa2'] }],
    },
    {
      name: 'the CI/CD Pipeline sample breaks its cycle at the dotted link back to Push Code',
      source: () => samples.find(sample => sample.title === 'CI/CD Pipeline')!.source,
      svg: [{ axis: 'y', order: ['A', 'B', 'C'] }, { axis: 'y', order: ['A', 'B', 'D'] }],
    },
    {
      name: 'a cycle in a subgraph breaks at the authored link back, though its decision has the most outgoing links',
      source: () => 'flowchart TD\n  subgraph S\n    login --> check{ok?}\n    check -->|no| login\n    check -->|yes| home\n    check -->|audit| log\n  end',
      svg: [{ axis: 'y', order: ['login', 'check', 'home'] }, { axis: 'y', order: ['login', 'check', 'log'] }],
    },
    {
      name: 'a nested subgraph linked forward to a node of its parent stays before it',
      source: () => 'flowchart LR\n  subgraph P\n    x\n    subgraph C\n      a --> b\n    end\n    b --> x\n    x --> y\n  end',
      svg: [{ axis: 'x', order: ['a', 'b', 'x', 'y'] }],
    },
    {
      name: 'xmiksay#397: a member no link enters sits beside the first member of its group it feeds',
      source: () => fixture('xmiksay-mermaid-397.mmd'),
      groups: ['zone1'],
      svg: [{ axis: 'y', order: ['vulns', 'sync'] }],
      levelGap: 'agent and toolgw share an SVG layer; the terminal levels each from its own outside source (flow, and ws or runner)',
    },
    {
      name: 'a crossed subgraph that follows its TB parent: its unlinked members share the level of the one a node links into',
      source: () => 'flowchart TB\n  subgraph S\n    direction RL\n    x\n    y\n    z\n  end\n  q --> x\n  y --> r',
      follows: [{ axis: 'y', groups: ['q', 'S'] }, { axis: 'y', groups: ['S', 'r'] }],
    },
    {
      name: 'a crossed subgraph that follows its LR parent: its unlinked members share the level of the one a node links into',
      source: () => 'flowchart LR\n  subgraph S\n    direction TB\n    x\n    y\n    z\n  end\n  q --> x\n  y --> r',
      follows: [{ axis: 'x', groups: ['q', 'S'] }, { axis: 'x', groups: ['S', 'r'] }],
    },
    {
      name: 'a subgraph a node links into follows that node as a unit: a member no link enters sits beside the entered one',
      source: () => 'flowchart TB\n  a --> b --> c\n  subgraph S\n    x\n    y\n  end\n  c --> x',
      follows: [{ axis: 'y', groups: ['c', 'S'] }],
    },
    {
      name: 'a node a subgraph links to follows all of it, not only the member linking to it',
      source: () => 'flowchart TB\n  subgraph S\n    x --> y\n  end\n  x --> a\n  a --> b --> c\n  y --> c',
      svg: [{ axis: 'y', order: ['x', 'y', 'a', 'b', 'c'] }],
      follows: [{ axis: 'y', groups: ['S', 'a'] }],
    },
    {
      name: 'a directed subgraph lines up its unlinked child subgraphs along its direction, in source order (TB)',
      source: () => 'flowchart TB\n  subgraph S\n    direction TB\n    subgraph A\n      a1\n      a2\n    end\n    subgraph B\n      b1\n    end\n  end',
      // A's unlinked a1 and a2 share a rank in the terminal; the SVG packs
      // them as separate components, into a column here only because S
      // states a direction (without one anywhere they form a row).
      groups: [],
      follows: [{ axis: 'y', groups: ['A', 'B'] }],
    },
    {
      name: 'a directed subgraph lines up its unlinked child subgraphs along its direction, in source order (LR)',
      source: () => 'flowchart LR\n  subgraph S\n    direction LR\n    subgraph A\n      a1\n      a2\n    end\n    subgraph B\n      b1\n    end\n  end',
      follows: [{ axis: 'x', groups: ['A', 'B'] }],
    },
    {
      name: 'mermaid#6337: LR SessionManager, FeatureHandlers and ClientMobX are rows of their composite states, TB Server, Client, ClientUI and WebSocketEvents columns',
      source: () => fixture('mermaid-6337.mmd'),
      // Its undirected composites' unlinked leaves are packed into rows by the
      // SVG's component packing, which the terminal does not follow.
      groups: [],
      follows: [
        { axis: 'x', groups: ['SessionState', 'EventHandlers'] }, { axis: 'x', groups: ['EventHandlers', 'ResponseEvents'] },
        { axis: 'x', groups: ['ChatHandler', 'FileHandler'] }, { axis: 'x', groups: ['FileHandler', 'AudioHandler'] }, { axis: 'x', groups: ['AudioHandler', 'GraphHandler'] },
        { axis: 'y', groups: ['SocketServer', 'SessionState'] }, { axis: 'y', groups: ['SessionState', 'ChatHandler'] },
        { axis: 'y', groups: ['ClientToServer', 'ServerToClient'] }, { axis: 'y', groups: ['Subcomponents', 'GraphSubcomponents'] },
        // Linked composites follow their links in their group's direction.
        { axis: 'x', groups: ['WebSocketStore', 'ChatStore'] }, { axis: 'y', groups: ['WebSocketStore', 'Subcomponents'] },
      ],
    },
    {
      name: 'frankenmermaid#14: an LR subgraph in a TB chart is laid out as a unit, in its own direction',
      source: () => fixture('frankenmermaid-14.mmd'),
      groups: ['EDUCATION', 'CHANNELS'],
      // Its parts (S with H, E, P) side by side across the chart's flow,
      // where its crossing routes leave and enter.
      svg: [{ axis: 'x', order: ['S', 'H', 'E', 'P'] }, { axis: 'x', order: ['EDU', 'V1', 'V2'] }],
    },
  ]

  const centre = (box: { x: number; y: number; w: number; h: number }, axis: 'x' | 'y') => axis === 'x' ? box.x + box.w / 2 : box.y + box.h / 2

  test.each(cases)('$name', ({ source: read, groups: only, svg, follows, levelGap }) => {
    const source = read()
    const parsed = parseMermaid(source)
    if (!parsed.ok || (parsed.value.body.kind !== 'flowchart' && parsed.value.body.kind !== 'state')) throw new Error('not a flowchart or state diagram')
    const flowchart = parsed.value.body.kind === 'flowchart'
    const graph = parsed.value.body.kind === 'flowchart' ? parsed.value.body.graph : parseGraph(source)
    const layout = layoutMermaid(parsed.value)
    for (const { axis, order } of svg ?? []) {
      const at = order.map(id => centre(node(layout, id), axis))
      expect([axis, order, at.every((value, i) => i === 0 || value > at[i - 1]!)]).toEqual([axis, order, true])
    }
    const directions = resolvedSubgraphDirections(flowchart ? flowchartLayoutGraph(graph) : graph)
    const groups = layout.groups
      .filter(group => !only || only.includes(group.id))
      .map(group => ({ id: group.id, members: group.members, horizontal: /^(?:LR|RL)$/.test(directions.get(group.id) ?? graph.direction) }))
    const membersOf = (id: string) => layout.groups.find(group => group.id === id)?.members ?? [id]
    for (const { axis, groups: [first, second] } of follows ?? []) {
      const end = Math.max(...membersOf(first).map(id => { const n = node(layout, id); return axis === 'x' ? n.x + n.w : n.y + n.h }))
      const start = Math.min(...membersOf(second).map(id => axis === 'x' ? node(layout, id).x : node(layout, id).y))
      expect(['svg', first, second, end < start]).toEqual(['svg', first, second, true])
    }
    for (const useAscii of [false, true]) {
      const format = useAscii ? 'ascii' : 'unicode'
      const { regions } = renderMermaidASCIIWithMeta(source, { useAscii, colorMode: 'none' })
      expect([format, detectGroupArrangement(layout, groups, regions, { levels: !levelGap })]).toEqual([format, []])
      const cells = (id: string) => regions.find(region => region.kind === 'node' && region.id === id)!
      for (const { axis, groups: [first, second] } of follows ?? []) {
        const end = Math.max(...membersOf(first).map(id => axis === 'x' ? cells(id).canvasColEnd : cells(id).canvasRow + (cells(id).rowSpan ?? 1)))
        const start = Math.min(...membersOf(second).map(id => axis === 'x' ? cells(id).canvasColStart : cells(id).canvasRow))
        expect([format, first, second, end <= start]).toEqual([format, first, second, true])
      }
    }
  })
})
