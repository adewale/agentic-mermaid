import { describe, expect, test } from 'bun:test'
import { withCertificationAsked } from '../shared/certification-ask.ts'
import { formatSvgNumber } from '../shared/svg-number.ts'
import fc from 'fast-check'
import { describeMermaidFacts } from '../agent/facts.ts'
import { asGitGraph, asMindmap, layoutMermaid, mutate, parseRegisteredMermaid as parseMermaid, renderMermaidASCIIWithMeta, serializeMermaid, verifyMermaid } from '../agent/index.ts'
import { visualWidth } from '../ascii/width.ts'
import { assessRenderedLayout, familyHardViolations } from '../family-rubric.ts'
import { gitGraphRouteViolations, layoutGitGraph } from '../gitgraph/layout.ts'
import { GitGraphParseError, parseGitGraph, parseMindmap, renderMermaidASCII, renderMermaidSVG, renderMermaidSVGWithReceipt, serializeGitGraph, serializeMindmap, verifyNoExternalRefs } from '../index.ts'
import * as rootExports from '../index.ts'
import { mindmapCloud, mindmapCloudOutline } from '../mindmap/geometry.ts'
import { layoutMindmap } from '../mindmap/layout.ts'
import { lowerMindmapScene } from '../mindmap/renderer.ts'
import { DefaultBackend, getFamily } from '../agent/core.ts'
import type { PositionedGitGraphCommit, PositionedGitGraphDiagram } from '../gitgraph/types.ts'
import { contrastRatio } from '../shared/color-math.ts'
import { DEFAULTS } from '../theme.ts'
import { decodedSvgAttributeValue, scanSvgStartTags } from '../svg-structure.ts'
import { BUILTIN_PALETTE_DEFINITIONS } from '../palette-catalog.ts'
import { connectorUnitTangent } from '../scene/connector-geometry.ts'
import { expectNearLinearGrowth } from './helpers/complexity.ts'
import { fcParameters } from './helpers/fc-parameters.ts'
import { startUpstreamMermaid } from './helpers/upstream-mermaid.ts'
import { officialDiagrams } from '../../eval/quality/real-diagrams.ts'

const MINDMAP = `mindmap
  accTitle: Product map
  accDescr: Product decisions and delivery
  root((Product))
    Research
      interviews[Interviews]
      :::research
      evidence{{Evidence}}
        ::icon(mdi:lightbulb)
    Delivery
      launch)Launch(
`

const GITGRAPH = `gitGraph LR:
  accTitle: Release history
  accDescr: Feature branch merged for release
  commit id:"base" msg:"Foundation"
  branch feature order:2
  commit id:"work" type:HIGHLIGHT tag:"beta" msg:"Build"
  checkout main
  commit id:"release" type:REVERSE
  branch patchline order:3
  commit id:"patch" msg:"Backport candidate"
  checkout main
  merge feature id:"merge" type:HIGHLIGHT tag:"v1"
  cherry-pick id:"patch" tag:"backport"
`

test.each(['LR', 'TB', 'BT'] as const)('GitGraph %s branch extents retain empty lanes and their own farthest commits', direction => {
  const diagram = parseGitGraph(`gitGraph ${direction}:\ncommit id:"base"\nbranch late order:3\ncommit id:"late"\ncheckout main\ncommit id:"main"\nbranch empty order:1\ncheckout main`)
  for (const parallelCommits of [false, true]) {
    const positioned = layoutGitGraph(diagram, { parallelCommits })
    expect(positioned.branches.map(branch => branch.name)).toEqual(['main', 'empty', 'late'])
    for (const branch of positioned.branches) {
      const own = positioned.commits.filter(commit => commit.branch === branch.name)
      const start = direction === 'LR' ? branch.x1 : branch.y1
      const end = direction === 'LR' ? branch.x2 : branch.y2
      expect(end, branch.name).toBeGreaterThan(start)
      for (const commit of own) {
        const coordinate = direction === 'LR' ? commit.x : commit.y
        expect(coordinate, `${branch.name} contains ${commit.id}`).toBeGreaterThanOrEqual(start)
        expect(coordinate, `${branch.name} contains ${commit.id}`).toBeLessThanOrEqual(end)
      }
    }
  }
})

test('fractional GitGraph branch extents contain their rounded commit boxes', () => {
  const source = `gitGraph
commit id: "1"
commit id: "2"
branch nice_feature
checkout nice_feature
commit id: "3"
checkout main
commit id: "4"
checkout nice_feature
branch very_nice_feature
checkout very_nice_feature
commit id: "5"
checkout main
commit id: "6"
checkout nice_feature
commit id: "7"
checkout main
merge nice_feature id: "customID" tag: "customTag" type: REVERSE
checkout very_nice_feature
commit id: "8"
checkout main
commit id: "9"`
  const parsed = parseMermaid(source)
  expect(parsed.ok).toBe(true)
  if (!parsed.ok) return
  const view = layoutMermaid(parsed.value)
  expect(familyHardViolations(assessRenderedLayout(view))).toEqual([])
  for (const group of view.groups)
    for (const id of group.members) {
      const node = view.nodes.find(node => node.id === id)!
      expect(node.x + node.w).toBeLessThanOrEqual(group.x + group.w)
      expect(node.y + node.h).toBeLessThanOrEqual(group.y + group.h)
    }
})

describe('Mindmap full-family citizenship', () => {
  test('preserves indentation semantics, shapes, icons, classes, and accessibility on stable round-trip', () => {
    const parsed = parseMindmap(MINDMAP)
    expect(parsed.accessibilityTitle).toBe('Product map')
    expect(parsed.root.children.map(node => node.id)).toEqual(['Research', 'Delivery'])
    expect(parsed.root.children[0]!.children.map(node => [node.id, node.shape])).toEqual([
      ['interviews', 'rect'],
      ['evidence', 'hexagon'],
    ])
    expect(parsed.root.children[0]!.children[0]!.className).toBe('research')
    expect(parsed.root.children[0]!.children[1]!.icon).toBe('mdi:lightbulb')
    const serialized = serializeMindmap(parsed)
    expect(serializeMindmap(parseMindmap(serialized))).toBe(serialized)
    const multilineA11y = parseMindmap('mindmap\n  accDescr {\n    A multiline description\n    across two lines\n  }\n  Root')
    expect(multilineA11y.accessibilityDescription).toBe('A multiline description\nacross two lines')
    expect(parseMindmap(serializeMindmap(multilineA11y))).toEqual(multilineA11y)
    const commented = parseMindmap('mindmap\n  root(Root)\n    child(Child) %% trailing comment')
    expect(commented.root.children[0]).toMatchObject({ id: 'child', label: 'Child', shape: 'rounded' })
    expect(parseMindmap('mindmap\n  root["100%% ready"]').root.label).toBe('100%% ready')
  })

  test('literal percent pairs survive node text, decorations, typed edits and trailing comments', async () => {
    const source = `mindmap
  root[100%% ready] %% root comment
    a %% b
    quoted["quoted%% label"]
    cloud)cloud%% label( %% cloud comment
      ::icon(mdi:foo%%bar) %% icon comment
      :::hot%%class
    %% real comment
    final(Final)`
    const parsed = parseMermaid(source)
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.error))
    const diagram = asMindmap(parsed.value)!
    expect(diagram.body.root.label).toBe('100%% ready')
    expect(diagram.body.root.children.map(node => [node.id, node.label])).toEqual([
      ['a %% b', 'a %% b'],
      ['quoted', 'quoted%% label'],
      ['cloud', 'cloud%% label'],
      ['final', 'Final'],
    ])
    expect(diagram.body.root.children[2]).toMatchObject({ icon: 'mdi:foo%%bar', className: 'hot%%class' })
    expect(verifyMermaid(diagram).warnings.filter(warning => warning.code === 'COMMENT_DROPPED')).toEqual([])
    const changed = mutate(diagram, { kind: 'add_node', id: 'added', label: 'more%%text', shape: 'rect', parent: 'root' })
    if (!changed.ok) throw new Error(changed.error.message)
    const written = serializeMermaid(changed.value)
    for (const text of ['root comment', 'cloud comment', 'icon comment', 'real comment']) expect(written.split(`%% ${text}`)).toHaveLength(2)
    const reloaded = parseMermaid(written)
    if (!reloaded.ok) throw new Error(JSON.stringify(reloaded.error))
    expect(describeMermaidFacts(reloaded.value)).toEqual(describeMermaidFacts(changed.value))
    const upstream = startUpstreamMermaid()
    try {
      const meaning = await upstream.project(written, diagram => {
        const root = diagram.db.getMindmap()
        return { label: root.descr, children: root.children.map((node: any) => ({ id: node.nodeId, label: node.descr, ...(node.icon ? { icon: node.icon } : {}), ...(node.class ? { className: node.class } : {}) })) }
      })
      expect(meaning).toEqual({
        ok: true,
        value: {
          label: '100%% ready',
          children: [
            { id: 'a %% b', label: 'a %% b' },
            { id: 'quoted', label: 'quoted%% label' },
            { id: 'cloud', label: 'cloud%% label', icon: 'mdi:foo%%bar', className: 'hot%%class' },
            { id: 'final', label: 'Final' },
            { id: 'added', label: 'more%%text' },
          ],
        },
      })
    } finally {
      upstream.close()
    }
    for (const label of ['100%% ready', 'a %% b', 'quoted%% label', 'cloud%% label', 'more%%text']) {
      expect(renderMermaidSVG(written)).toContain(label)
      expect(renderMermaidASCII(written)).toContain(label)
    }
  })

  test('a repeated identity is another node, never an overwrite, and keeps its authored text', () => {
    // Mermaid 12.2.0 accepts repeated node text and repeated explicit ids.
    // Each later occurrence gets the next free `<identity>#<n>`; an authored
    // `X#2` keeps its own name, so the second `X` becomes `X#3`.
    const source = 'mindmap\n  root((R))\n    A\n      X\n    B\n      X\n    X#2\n    dup[First]\n    dup[Second]\n'
    const diagram = parseMindmap(source)
    const nodes: Array<{ id: string; sourceId?: string; label: string; parent?: string }> = []
    const visit = (node: typeof diagram.root, parent?: string): void => {
      nodes.push({ id: node.id, ...(node.sourceId ? { sourceId: node.sourceId } : {}), label: node.label, ...(parent ? { parent } : {}) })
      node.children.forEach(child => visit(child, node.id))
    }
    visit(diagram.root)
    expect(nodes).toEqual([
      { id: 'root', label: 'R' },
      { id: 'A', label: 'A', parent: 'root' },
      { id: 'X', label: 'X', parent: 'A' },
      { id: 'B', label: 'B', parent: 'root' },
      { id: 'X#3', sourceId: 'X', label: 'X', parent: 'B' },
      { id: 'X#2', label: 'X#2', parent: 'root' },
      { id: 'dup', label: 'First', parent: 'root' },
      { id: 'dup#2', sourceId: 'dup', label: 'Second', parent: 'root' },
    ])
    expect(serializeMindmap(diagram)).toBe(source)
    expect(parseMindmap(serializeMindmap(diagram))).toEqual(diagram)
    const ascii = renderMermaidASCII(source)
    expect(ascii.split('─ X\n')).toHaveLength(3)
    expect(ascii).toContain('[Second]')
    // The never-thrown duplicate-identity error class was removed in 0.6.0.
    expect('MindmapDuplicateIdError' in rootExports).toBe(false)
  })

  test('rejects empty icon decorations instead of dropping them on round-trip', () => {
    for (const decoration of ['::icon()', '::icon(   )']) {
      expect(() => parseMindmap(`mindmap\n  Root\n    ${decoration}`), decoration).toThrow('Mindmap icon decoration must contain a non-empty value')
    }
  })

  test('lays out a deterministic central hierarchy with side-monotone subtrees and one branch per non-root node', () => {
    const first = layoutMindmap(parseMindmap(MINDMAP))
    const second = layoutMindmap(parseMindmap(MINDMAP))
    expect(second).toEqual(first)
    expect(first.edges).toHaveLength(first.nodes.length - 1)
    const byId = new Map(first.nodes.map(node => [node.id, node]))
    for (const edge of first.edges) {
      const parent = byId.get(edge.from)!
      const child = byId.get(edge.to)!
      expect(child.side).not.toBe('root')
      if (child.side === 'right') expect(child.x).toBeGreaterThan(parent.x)
      else expect(child.x + child.width).toBeLessThan(parent.x + parent.width)
      expect(edge.d).toContain(' C ')
    }

    const scene = lowerMindmapScene({
      positioned: first,
      colors: DEFAULTS,
      resolved: { renderOptions: {} },
    })
    const connectors = scene.parts.filter(part => part.kind === 'connector')
    expect(connectors).toHaveLength(first.edges.length)
    first.edges.forEach((edge, index) => {
      const connector = connectors[index]!
      expect({ index, kind: connector.kind, geometry: connector.kind === 'connector' ? connector.route.geometry.kind : null }).toEqual({ index, kind: 'connector', geometry: 'path' })
      if (connector.kind !== 'connector' || connector.route.geometry.kind !== 'path') return
      const [start, control1, , join, end] = edge.points
      expect(connector.route.geometry.points).not.toEqual(edge.points)
      // The drawn route holds its ends as the SVG writes them.
      const written = (point: { x: number; y: number }) => ({ x: Number(formatSvgNumber(point.x)), y: Number(formatSvgNumber(point.y)) })
      expect(connector.route.geometry.points[0]).toEqual(written(start!))
      expect(connector.route.geometry.points.at(-1)).toEqual(written(end!))
      expect(connector.route.startTangent).toEqual(connectorUnitTangent(start!, control1!))
      expect(connector.route.endTangent).toEqual(connectorUnitTangent(join!, end!))
    })
  })

  // Read from the rendered SVG: a node's ink region is the union of its shape
  // pieces, each grown by half its stroke; its label's glyph band is each
  // line its fitted width, from 0.8em above its baseline to 0.25em below.
  type P = { x: number; y: number }
  type Box = { x0: number; y0: number; x1: number; y1: number }
  const num = (tag: string, name: string) => Number(tag.match(new RegExp(` ${name}="([^"]+)"`))?.[1])
  const ring = (n: number, at: (t: number) => P) => Array.from({ length: n }, (_, k) => at((2 * Math.PI * k) / n))
  const readMindmapInk = (svg: string) => {
    // Each piece: a point-inside test for its grown region and samples of that region's edge.
    const piece = (tag: string) => {
      const grow = tag.includes('stroke-width') && !/stroke="none"/.test(tag) && / stroke="/.test(tag) ? num(tag, 'stroke-width') / 2 : 0
      if (tag.startsWith('<circle') || tag.startsWith('<ellipse')) {
        const cx = num(tag, 'cx'), cy = num(tag, 'cy'), rx = tag.startsWith('<circle') ? num(tag, 'r') : num(tag, 'rx'), ry = tag.startsWith('<circle') ? rx : num(tag, 'ry')
        const edge = ring(720, t => {
          const nx = Math.cos(t) / rx, ny = Math.sin(t) / ry, n = Math.hypot(nx, ny)
          return { x: cx + rx * Math.cos(t) + (grow * nx) / n, y: cy + ry * Math.sin(t) + (grow * ny) / n }
        })
        return { edge, inside: (p: P, shrink = 0) => ((p.x - cx) / (rx + grow - shrink)) ** 2 + ((p.y - cy) / (ry + grow - shrink)) ** 2 <= 1 }
      }
      const corners = tag.startsWith('<rect')
        ? [[num(tag, 'x'), num(tag, 'y')], [num(tag, 'x') + num(tag, 'width'), num(tag, 'y')], [num(tag, 'x') + num(tag, 'width'), num(tag, 'y') + num(tag, 'height')], [num(tag, 'x'), num(tag, 'y') + num(tag, 'height')]].map(([x, y]) => ({ x: x!, y: y! }))
        : tag.startsWith('<path') ? cubicOutline(tag.match(/ d="([^"]+)"/)![1]!)
        : tag.match(/points="([^"]+)"/)![1]!.trim().split(/\s+/).map(pair => ({ x: Number(pair.split(',')[0]), y: Number(pair.split(',')[1]) }))
      // A rect's rounded corners are cut back by its radius, to their arcs.
      const radius = tag.startsWith('<rect') ? num(tag, 'rx') || 0 : 0
      const centreLine = corners.flatMap((a, i) => {
        const b = corners[(i + 1) % corners.length]!, length = Math.hypot(b.x - a.x, b.y - a.y), ux = (b.x - a.x) / length, uy = (b.y - a.y) / length
        const straight = Array.from({ length: Math.ceil(length - 2 * radius) * 4 + 1 }, (_, k) => ({ x: a.x + ux * (radius + k / 4), y: a.y + uy * (radius + k / 4) }))
        const c = { x: b.x - ux * radius - uy * radius, y: b.y - uy * radius + ux * radius }
        const start = Math.atan2(-ux, uy)
        return [...straight, ...(radius ? Array.from({ length: 90 }, (_, k) => ({ x: c.x + radius * Math.cos(start + (k / 90) * (Math.PI / 2)), y: c.y + radius * Math.sin(start + (k / 90) * (Math.PI / 2)) })) : [])]
      })
      const inPolygon = (p: P) => {
        let odd = false
        for (let i = 0, j = corners.length - 1; i < corners.length; j = i++) if ((corners[i]!.y > p.y) !== (corners[j]!.y > p.y) && p.x < ((corners[j]!.x - corners[i]!.x) * (p.y - corners[i]!.y)) / (corners[j]!.y - corners[i]!.y) + corners[i]!.x) odd = !odd
        return odd
      }
      const nearLine = (p: P, reach: number) => centreLine.some(q => Math.hypot(p.x - q.x, p.y - q.y) <= reach)
      const inside = (p: P, shrink = 0) => (inPolygon(p) && (radius === 0 || !cutCorner(p))) || nearLine(p, grow - shrink)
      const cutCorner = (p: P) => corners.some((corner, i) => {
        const prev = corners[(i + corners.length - 1) % corners.length]!, next = corners[(i + 1) % corners.length]!
        const toward = (q: P) => ({ x: (q.x - corner.x) / Math.hypot(q.x - corner.x, q.y - corner.y), y: (q.y - corner.y) / Math.hypot(q.x - corner.x, q.y - corner.y) })
        const u = toward(prev), v = toward(next), du = (p.x - corner.x) * u.x + (p.y - corner.y) * u.y, dv = (p.x - corner.x) * v.x + (p.y - corner.y) * v.y
        return du < radius && dv < radius && Math.hypot(du - radius, dv - radius) > radius
      })
      // Grown outward: each centre-line sample pushed `grow` away from the inside.
      const edge = grow === 0 ? centreLine : centreLine.flatMap(q => ring(8, t => ({ x: q.x + grow * Math.cos(t), y: q.y + grow * Math.sin(t) }))).filter(p => !inPolygon(p) || (radius > 0 && cutCorner(p)))
      return { edge, inside }
    }
    // A closed `M…C…Z` path, sampled 16 times per curve into a polygon.
    const cubicOutline = (d: string): P[] => {
      const v = d.match(/-?[\d.]+/g)!.map(Number), out: P[] = [{ x: v[0]!, y: v[1]! }]
      for (let i = 2; i + 5 < v.length; i += 6) {
        const p0 = out.at(-1)!, [x1, y1, x2, y2, x3, y3] = v.slice(i, i + 6) as [number, number, number, number, number, number]
        for (let k = 1; k <= 16; k++) {
          const t = k / 16, u = 1 - t
          out.push({ x: u * u * u * p0.x + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3, y: u * u * u * p0.y + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3 })
        }
      }
      // The polygon closes itself: drop the end point that repeats the start.
      return out.filter((p, i) => i === 0 || Math.hypot(p.x - out[0]!.x, p.y - out[0]!.y) > 1e-3)
    }
    const nodes = new Map<string, { inside: (p: P) => boolean; edge: P[]; labelBands: Box[] }>()
    // Each node's markup runs to the next node (an icon nests its own group).
    for (const [, id, body] of svg.matchAll(/<g class="mindmap-node[^"]*" data-id="([^"]+)"[^>]*>([\s\S]*?)(?=<g class="mindmap-node|<\/svg>)/g)) {
      const tags = [...body!.matchAll(/<[^>]+>/g)].map(([tag]) => tag)
      const pieces = tags.slice(0, tags.findIndex(tag => !/^<(?:circle|ellipse|rect|polygon|path)\b/.test(tag))).map(piece)
      const inside = (p: P) => pieces.some(item => item.inside(p))
      // The outline: piece edges not inside another piece.
      const edge = pieces.flatMap((item, i) => item.edge.filter(p => !pieces.some((other, j) => j !== i && other.inside(p, 0.3))))
      const text = tags.find(tag => tag.startsWith('<text'))!, size = num(text, 'font-size'), x = num(text, 'x')
      let baseline = num(text, 'y') + (num(text, 'dy') || 0)
      const lines = tags.filter(tag => tag.startsWith('<tspan')).map(tag => ({ width: num(tag, 'textLength'), dy: num(tag, 'dy') }))
      const labelBands = (lines.length ? lines : [{ width: num(text, 'textLength'), dy: 0 }]).map(line => {
        baseline += line.dy || 0
        return { x0: x - line.width / 2, x1: x + line.width / 2, y0: baseline - 0.8 * size, y1: baseline + 0.25 * size }
      })
      nodes.set(id!, { inside, edge, labelBands })
    }
    const branches = [...svg.matchAll(/<path class="mindmap-edge"[^>]* d="([^"]+)"[^>]* data-from="([^"]+)" data-to="([^"]+)"/g)].map(([, d, from, to]) => ({ d: d!, from: from!, to: to! }))
    return { nodes, branches, cubicOutline }
  }
  const bandSamples = (b: Box): P[] => [...Array.from({ length: 41 }, (_, k) => [{ x: b.x0 + ((b.x1 - b.x0) * k) / 40, y: b.y0 }, { x: b.x0 + ((b.x1 - b.x0) * k) / 40, y: b.y1 }]).flat(), ...Array.from({ length: 9 }, (_, k) => [{ x: b.x0, y: b.y0 + ((b.y1 - b.y0) * k) / 8 }, { x: b.x1, y: b.y0 + ((b.y1 - b.y0) * k) / 8 }]).flat()]

  // Read from the rendered SVG: a node's outline is the union of its shape
  // pieces, each grown by half its stroke (the outer edge of its ink). A
  // `)cloud(` was one ellipse, so the author's cloud read as an ellipse; a
  // long `))bang((` label ran past the burst's inner points. Every label keeps
  // 1.5px of outline ink plus a 2px gap inside its outline, and every branch
  // ends in the outline's ink. Outlines are node cards, so the paint proof
  // must show each curved branch apart from the nodes it passes.
  const SHAPES = { default: (t: string) => t, rect: (t: string) => `[${t}]`, rounded: (t: string) => `(${t})`, circle: (t: string) => `((${t}))`, cloud: (t: string) => `)${t}(`, bang: (t: string) => `))${t}((`, hexagon: (t: string) => `{{${t}}}` }
  test.each(Object.keys(SHAPES) as Array<keyof typeof SHAPES>)('%s outlines hold their labels, and branches end on them', shape => {
    const labels = ['C', 'A much longer label that wraps onto a second line', 'Two<br/>lines', 'Three<br/>short<br/>lines']
    const source = ['mindmap', '  root((R))', ...labels.map((label, i) => `    n${i}${SHAPES[shape](label)}`), `    n9${SHAPES[shape]('Icon')}`, '      ::icon(fa fa-book)', `      n10${SHAPES[shape]('Leaf')}`].join('\n')
    // The certificate is read, so the render asks for it (plan decision 45).
    const { svg, receipt } = withCertificationAsked('report', () => renderMermaidSVGWithReceipt(source))
    expect(receipt.layoutCertification?.status).toBe('passed')
    const { nodes, branches, cubicOutline } = readMindmapInk(svg)
    const findings: string[] = []
    for (const [id, node] of nodes) {
      if (id === 'root') continue
      const samples = node.labelBands.flatMap(bandSamples)
      const outside = samples.filter(p => !node.inside(p)).length
      const gap = Math.min(...samples.map(p => Math.min(...node.edge.map(q => Math.hypot(p.x - q.x, p.y - q.y)))))
      if (outside || gap < 3.5) findings.push(`${id}: label ${outside ? `${outside} samples outside its outline` : `${gap.toFixed(2)}px from its outline`}`)
    }
    for (const { d, from, to } of branches) {
      const values = d.match(/-?[\d.]+/g)!.map(Number)
      for (const [id, p] of [[from, { x: values[0]!, y: values[1]! }], [to, { x: values.at(-2)!, y: values.at(-1)! }]] as const) {
        const node = nodes.get(id)!, depth = Math.min(...node.edge.map(q => Math.hypot(p.x - q.x, p.y - q.y)))
        // In the outline's ink: inside its outer edge and within its 1.5px stroke.
        if (!node.inside(p) || depth > 1.75) findings.push(`${from}->${to}: ends ${node.inside(p) ? `${depth.toFixed(2)}px inside` : 'outside'} ${id}'s outline`)
      }
    }
    if (shape === 'cloud') {
      // A cloud's outline is scalloped: a ring of lobes, each bulging out
      // between the dips where it meets its neighbours, so it is not convex.
      for (const [id, node] of nodes) {
        if (id === 'root') continue
        const xs = node.edge.map(p => p.x), ys = node.edge.map(p => p.y), cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2
        const angle = (p: P) => Math.atan2(p.y - cy, p.x - cx)
        // Outline distance from the centre at 360 bearings; count its dips.
        const reach = Array.from({ length: 360 }, (_, k) => Math.max(0, ...node.edge.filter(p => Math.abs(((angle(p) - (k * Math.PI) / 180 + 3 * Math.PI) % (2 * Math.PI)) - Math.PI) < Math.PI / 360).map(p => Math.hypot(p.x - cx, p.y - cy) / Math.hypot((Math.max(...xs) - cx) * Math.cos(angle(p)), (Math.max(...ys) - cy) * Math.sin(angle(p))))))
        const dips = reach.filter((value, k) => value > 0 && value < reach[(k + 359) % 360]! && value <= reach[(k + 1) % 360]! && value < Math.max(...Array.from({ length: 21 }, (_, j) => reach[(k + j + 350) % 360]!)) - 0.02).length
        if (dips < 8) findings.push(`${id}: cloud outline has ${dips} dips, not a scalloped ring`)
      }
      // Boxes whose lobe count rounds down, so lobes spread wider and the
      // core reaches past a cusp: the label room counts every lobe and the
      // core (mindmapOutlineHolds), so every point of their edges lies inside
      // the outline drawn for the same box.
      for (const [width, height] of [[293, 120], [73, 30]] as const) {
        const cloud = mindmapCloud({ x: 0, y: 0, width, height }), { start, curves } = mindmapCloudOutline(cloud)
        const xy = (p: P) => `${p.x.toFixed(3)} ${p.y.toFixed(3)}`
        const outline = cubicOutline(`M${xy(start)}${curves.map(c => `C${c.map(xy).join(' ')}`).join('')}`)
        const inOutline = (p: P) => {
          let odd = false
          for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) if ((outline[i]!.y > p.y) !== (outline[j]!.y > p.y) && p.x < ((outline[j]!.x - outline[i]!.x) * (p.y - outline[i]!.y)) / (outline[j]!.y - outline[i]!.y) + outline[i]!.x) odd = !odd
          // The 16 samples per curve cut inside its arc by under 0.05px.
          return odd || outline.some((a, i) => {
            const b = outline[(i + 1) % outline.length]!, dx = b.x - a.x, dy = b.y - a.y, t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)))
            return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy) <= 0.05
          })
        }
        const edges = [...cloud.lobes.map(lobe => ({ cx: lobe.cx, cy: lobe.cy, rx: lobe.r, ry: lobe.r })), cloud.core]
        const escaped = edges.flatMap(e => ring(360, t => ({ x: e.cx + e.rx * Math.cos(t), y: e.cy + e.ry * Math.sin(t) }))).filter(p => !inOutline(p))
        if (escaped.length) findings.push(`${width}x${height} cloud: ${escaped.length} edge points of its lobes and core outside its outline`)
      }
    }
    expect(findings).toEqual([])
  })

  // Reduced from a seeded random mindmap: the branch n4->n12 bulges past the
  // empty corner of circle n10's box, 9.6px from its outline, so its ink stays
  // well clear. A proof against the box alone left it unverified.
  test('a branch passing the empty corner of a round node keeps a passed certificate', () => {
    const source = ['mindmap', '  root(Go)', '      n4(Plan<br/>Go)', '          n7)Three<br/>short<br/>lines(', '          n8{{A much longer label that wraps onto a second line}}', '          n10((A much longer label that wraps onto a second line))', '          n12))Go(('].join('\n')
    expect(withCertificationAsked('report', () => renderMermaidSVGWithReceipt(source)).receipt.layoutCertification).toMatchObject({ status: 'passed', issues: [] })
  })

  // A branch's ink, read from its rendered path and stroke, never meets the
  // ink of a node it does not join, and no label's glyph band meets another
  // node's ink, in either layout. Examples, reduced from seeded random maps:
  // a branch into a burst ran on inside the burst's column, across the
  // burst's next sibling (2.1px of shared ink), and a circle taller than its
  // one child overhung the sibling below it, over that sibling's label.
  test('branches and labels stay clear of every node they do not belong to', () => {
    const labels = ['A', 'Go', 'Interviews and notes', 'A much longer label that wraps onto a second line', 'Three<br/>short<br/>lines', 'Plan<br/>Launch cloud']
    const shapes = Object.keys(SHAPES) as Array<keyof typeof SHAPES>
    const nodeArb = fc.record({ depth: fc.integer({ min: 1, max: 4 }), shape: fc.constantFrom(...shapes), label: fc.constantFrom(...labels), icon: fc.boolean() })
    const mapArb = fc.record({ tidy: fc.boolean(), root: fc.record({ shape: fc.constantFrom(...shapes), label: fc.constantFrom(...labels) }), nodes: fc.array(nodeArb, { minLength: 1, maxLength: 14 }) })
    type MapCase = typeof mapArb extends fc.Arbitrary<infer T> ? T : never
    const node = (shape: keyof typeof SHAPES, label: string) => ({ depth: 1, shape, label, icon: false })
    const sourceOf = ({ tidy, root, nodes }: MapCase): string => {
      const text = (id: string, shape: keyof typeof SHAPES, label: string) => shape === 'default' ? label.replaceAll('<br/>', ' ') : `${id}${SHAPES[shape](label)}`
      const lines = [...(tidy ? ['---', 'config:', '  layout: tidy-tree', '---'] : []), 'mindmap', `  ${text('root', root.shape, root.label)}`]
      let previous = 0
      nodes.forEach((item, i) => {
        const depth = Math.min(item.depth, previous + 1)
        previous = depth
        lines.push(`${'  '.repeat(depth + 1)}${text(`n${i}`, item.shape, item.label)}`)
        if (item.icon) lines.push(`${'  '.repeat(depth + 2)}::icon(fa fa-book)`)
      })
      return lines.join('\n')
    }
    // A branch path's centre line: `M`, one cubic `C`, then straight `L` runs.
    const centreLine = (d: string): P[] => {
      const v = d.match(/-?[\d.]+/g)!.map(Number), out: P[] = [{ x: v[0]!, y: v[1]! }]
      for (let k = 1; k <= 200; k++) {
        const t = k / 200, u = 1 - t
        out.push({ x: u ** 3 * v[0]! + 3 * u * u * t * v[2]! + 3 * u * t * t * v[4]! + t ** 3 * v[6]!, y: u ** 3 * v[1]! + 3 * u * u * t * v[3]! + 3 * u * t * t * v[5]! + t ** 3 * v[7]! })
      }
      for (let i = 8; i + 1 < v.length; i += 2) {
        const a = out.at(-1)!
        for (let k = 1; k <= 20; k++) out.push({ x: a.x + ((v[i]! - a.x) * k) / 20, y: a.y + ((v[i + 1]! - a.y) * k) / 20 })
      }
      return out
    }
    fc.assert(
      fc.property(mapArb, map => {
        const source = sourceOf(map)
        const { svg, receipt } = withCertificationAsked('report', () => renderMermaidSVGWithReceipt(source))
        const { nodes } = readMindmapInk(svg)
        const extent = new Map([...nodes].map(([id, n]) => [id, { x0: Math.min(...n.edge.map(p => p.x)), x1: Math.max(...n.edge.map(p => p.x)), y0: Math.min(...n.edge.map(p => p.y)), y1: Math.max(...n.edge.map(p => p.y)) }]))
        const near = (id: string, p: P, reach: number) => { const e = extent.get(id)!; return p.x >= e.x0 - reach && p.x <= e.x1 + reach && p.y >= e.y0 - reach && p.y <= e.y1 + reach }
        const findings: string[] = []
        for (const [, tag, d, from, to] of svg.matchAll(/(<path class="mindmap-edge"[^>]* d="([^"]+)"[^>]* data-from="([^"]+)" data-to="([^"]+)"[^>]*>)/g)) {
          const half = num(tag!, 'stroke-width') / 2
          const line = centreLine(d!)
          for (const [id, other] of nodes) {
            if (id === from || id === to) continue
            const met = line.filter(p => near(id, p, half)).find(p => other.inside(p) || other.edge.some(q => Math.hypot(p.x - q.x, p.y - q.y) < half))
            if (met) findings.push(`${from}->${to} meets ${id} at ${met.x.toFixed(1)},${met.y.toFixed(1)}`)
          }
        }
        for (const [id, labelled] of nodes) {
          const samples = labelled.labelBands.flatMap(bandSamples)
          for (const [otherId, other] of nodes) if (otherId !== id && samples.some(p => near(otherId, p, 0) && other.inside(p))) findings.push(`${id}'s label meets ${otherId}`)
        }
        expect({ source, findings, certificate: receipt.layoutCertification?.status }).toEqual({ source, findings: [], certificate: 'passed' })
      }),
      fcParameters({
        numRuns: 100,
        seed: 1504,
        examples: [
          [{ tidy: false, root: { shape: 'default', label: 'A' }, nodes: [node('default', 'A'), node('default', 'Go'), { ...node('bang', 'Interviews and notes'), depth: 2 }, ...['A', 'Go', 'A', 'Go'].map(label => ({ ...node('default', label), depth: 2 }))] }],
          [{ tidy: false, root: { shape: 'default', label: 'A' }, nodes: [node('default', 'A'), { ...node('circle', 'A much longer label that wraps onto a second line'), depth: 2 }, { ...node('default', 'Go'), depth: 3 }, { ...node('default', 'Go'), depth: 2 }] }],
        ],
      }),
    )
  })

  test('supports typed tree edits with cycle and duplicate guards', () => {
    const parsed = parseMermaid('mindmap\n  root\n    Alpha\n    Beta')
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const narrowed = asMindmap(parsed.value)
    expect(narrowed).not.toBeNull()
    if (!narrowed) return
    const added = mutate(narrowed, { kind: 'add_node', id: 'proof', label: 'Proof', shape: 'rect', parent: 'Alpha' })
    expect(added.ok).toBe(true)
    if (!added.ok) return
    expect(serializeMermaid(added.value)).toContain('proof[Proof]')
    const cycle = mutate(added.value, { kind: 'move_node', id: 'Alpha', parent: 'proof' })
    expect(cycle).toMatchObject({ ok: false, error: { code: 'INVALID_OP' } })
    const duplicate = mutate(added.value, { kind: 'rename_node', from: 'Beta', to: 'proof' })
    expect(duplicate).toMatchObject({ ok: false, error: { code: 'DUPLICATE_NODE' } })
  })

  test('renders accessible, reference-safe SVG and grapheme-safe bounded terminal output', () => {
    const source = 'mindmap\n  根((製品 🧭))\n    調査\n      家族 👨‍👩‍👧‍👦\n    出荷'
    const svg = renderMermaidSVG(source, { embedFontImport: false })
    expect(svg).toContain('data-id="根"')
    expect(svg).toContain('aria-roledescription="mindmap"')
    expect(verifyNoExternalRefs(svg)).toEqual({ ok: true, refs: [] })
    const text = renderMermaidASCII(source, { targetWidth: 44 })
    expect(Math.max(...text.split('\n').map(visualWidth))).toBeLessThanOrEqual(44)
    expect(text).toContain('👨‍👩‍👧‍👦')
    expect(verifyMermaid(source).ok).toBe(true)
  })

  test('root text remains WCAG AA against the accent fill in every built-in palette', () => {
    for (const { inputName: name, colors: theme } of BUILTIN_PALETTE_DEFINITIONS) {
      const svg = renderMermaidSVG('mindmap\n  Root\n    Child', { ...theme, embedFontImport: false })
      const root = svg.match(/<g class="mindmap-node depth-0"[^>]*>[\s\S]*?<\/g>/)?.[0] ?? ''
      const fill = root.match(/<(?:rect|circle|ellipse|polygon)[^>]*\sfill="([^"]+)"/)?.[1]
      const text = root.match(/<text[^>]*\sfill="([^"]+)"/)?.[1]
      expect(fill, `${name} root fill`).toBeDefined()
      expect(text, `${name} root text`).toBeDefined()
      expect(contrastRatio(text!, fill!), `${name} root contrast`).toBeGreaterThanOrEqual(4.5)
    }
  })

  test('wires documented config and reports invalid/unknown fields instead of swallowing them', () => {
    const source = 'mindmap\n  Root\n    A very long child label that needs deterministic wrapping'
    const base = renderMermaidSVG(source, { embedFontImport: false })
    const configured = renderMermaidSVG(source, { embedFontImport: false, mermaidConfig: { mindmap: { padding: 70, maxNodeWidth: 80 } } })
    expect(configured).not.toBe(base)
    const diagnostics: string[] = []
    renderMermaidSVG(source, {
      embedFontImport: false,
      mermaidConfig: { mindmap: { padding: -1 } },
      onConfigDiagnostic: diagnostic => diagnostics.push(diagnostic.field),
    })
    expect(diagnostics).toContain('mindmap.padding')
    const verified = verifyMermaid('---\nconfig:\n  mindmap:\n    unknownSpacing: 4\n---\nmindmap\n  Root\n    Child')
    expect(verified.warnings).toContainEqual(expect.objectContaining({ code: 'INEFFECTIVE_CONFIG', field: 'mindmap.unknownSpacing' }))
  })

  // Generated trees whose text repeats across and within branches (including
  // an authored name shaped like a generated id), at several indentation
  // units. Each node is (depth, text); a node is at most one level deeper
  // than the one before it.
  const repeatedTextTreeArb = fc.tuple(
    fc.array(fc.tuple(fc.nat(), fc.constantFrom('A', 'B', 'X', 'Y', 'X#2', 'X#3')), { minLength: 1, maxLength: 10 }),
    fc.constantFrom(1, 2, 4),
  ).map(([picks, unit]) => {
    const nodes: Array<{ depth: number; text: string }> = [{ depth: 0, text: 'Root' }]
    for (const [pick, text] of picks) nodes.push({ depth: 1 + pick % (nodes[nodes.length - 1]!.depth + 1), text })
    const lines = (step: number, base: number) => ['mindmap', ...nodes.map(node => `${' '.repeat(base + node.depth * step)}${node.text}`)].join('\n') + '\n'
    return { nodes, source: lines(unit, 2), canonical: lines(2, 2) }
  })
  const preorder = (root: ReturnType<typeof parseMindmap>['root']) => {
    const out: Array<{ id: string; sourceId?: string; label: string; depth: number }> = []
    const visit = (node: typeof root, depth: number): void => { out.push({ id: node.id, ...(node.sourceId ? { sourceId: node.sourceId } : {}), label: node.label, depth }); node.children.forEach(child => visit(child, depth + 1)) }
    visit(root, 0)
    return out
  }

  test('keeps deterministic tree invariants and distinct identities under generated repeated text', () => {
    fc.assert(
      fc.property(repeatedTextTreeArb, ({ nodes, source, canonical }) => {
        const parsed = parseMindmap(source)
        const read = preorder(parsed.root)
        // Every node is read, in order and at its depth, with its own text.
        expect(read.map(node => [node.depth, node.label])).toEqual(nodes.map(node => [node.depth, node.text]))
        // Identities are distinct; the authored identity is the node's text;
        // a text's first node keeps it as its id (so an authored `X#2` is
        // never displaced), and each later one is numbered from it.
        expect(new Set(read.map(node => node.id)).size).toBe(read.length)
        for (const [index, node] of read.entries()) {
          expect(node.sourceId ?? node.id).toBe(node.label)
          const first = read.findIndex(other => other.label === node.label) === index
          expect(node.id === node.label).toBe(first)
          if (!first) expect(node.id.startsWith(`${node.label}#`)).toBe(true)
        }
        const layout = layoutMindmap(parsed)
        expect(layout.nodes).toHaveLength(nodes.length)
        expect(layout.edges).toHaveLength(nodes.length - 1)
        // The writer keeps the author's text; reading it back is identity.
        expect(serializeMindmap(parsed)).toBe(canonical)
        expect(parseMindmap(serializeMindmap(parsed))).toEqual(parsed)
        // Typed body and canonical source agree with the authored reading.
        const typed = parseMermaid(source)
        if (!typed.ok || typed.value.body.kind !== 'mindmap') throw new Error(JSON.stringify(typed))
        expect(typed.value.body.root).toEqual(parsed.root)
        const reread = parseMermaid(typed.value.canonicalSource)
        if (!reread.ok) throw new Error(JSON.stringify(reread.error))
        expect(reread.value.body).toEqual(typed.value.body)
        expect(describeMermaidFacts(typed.value).filter(fact => fact.startsWith('node ') && fact.includes(' : '))).toHaveLength(nodes.length)
      }),
      fcParameters({ numRuns: 60, seed: 1501 }),
    )
  })

  test('typed edits on repeated text keep the ids a fresh parse gives', () => {
    fc.assert(
      fc.property(repeatedTextTreeArb.filter(tree => tree.nodes.length > 1), fc.nat(), ({ source }, pick) => {
        const typed = parseMermaid(source)
        if (!typed.ok) throw new Error(JSON.stringify(typed.error))
        const ids = preorder((typed.value.body as { root: ReturnType<typeof parseMindmap>['root'] }).root).map(node => node.id)
        const target = ids[1 + pick % (ids.length - 1)]!
        for (const op of [
          { kind: 'remove_node', id: target, recursive: true },
          { kind: 'move_node', id: target, parent: 'Root', index: 0 },
          { kind: 'set_icon', id: target, icon: 'fa fa-book' },
        ] as const) {
          const edited = mutate(typed.value, op)
          if (!edited.ok) throw new Error(`${JSON.stringify(op)}: ${edited.error.message}`)
          const written = serializeMermaid(edited.value)
          const fresh = parseMermaid(written)
          if (!fresh.ok) throw new Error(JSON.stringify(fresh.error))
          expect(fresh.value.body).toEqual(edited.value.body)
        }
      }),
      fcParameters({ numRuns: 40, seed: 1502 }),
    )
  })

  test('generated repeated-text mindmaps and their written source are valid Mermaid', async () => {
    const upstream = startUpstreamMermaid()
    try {
      await fc.assert(
        fc.asyncProperty(repeatedTextTreeArb, async ({ source }) => {
          expect(await upstream.accepts(source)).toBe(true)
          expect(await upstream.accepts(serializeMindmap(parseMindmap(source)))).toBe(true)
        }),
        fcParameters({ numRuns: 8, seed: 1503 }),
      )
    } finally {
      upstream.close()
    }
  }, 60_000)
})

function publicGitGraphCommit(id: string, sequence: number): PositionedGitGraphCommit {
  return { id, sequence, type: 'NORMAL', customType: 'NORMAL', tags: [], branch: 'main',
    parents: [], source: 'commit', customId: true, x: 60 + sequence * 60, y: 80, lane: 0 }
}

function publicGitGraphScene(commits: PositionedGitGraphCommit[]) {
  const lower = getFamily('gitgraph')?.lowerScene
  if (!lower) throw new Error('public GitGraph family lowering is unavailable')
  const positioned: PositionedGitGraphDiagram = {
    width: 260, height: 160, direction: 'LR', commits, edges: [],
    branches: [{ name: 'main', order: 0, sequence: 0, lane: 0, x1: 40, y1: 80, x2: 220, y2: 80 }],
    showBranches: false, showCommitLabel: false, rotateCommitLabel: false,
  }
  return lower({ positioned, colors: { bg: '#ffffff', fg: '#111111' },
    resolved: { renderOptions: {}, familyAppearance: { themeVariables: {} } } })
}

describe('GitGraph full-family citizenship', () => {

  test('single-commit requests preserve every semantic and visual type pairing and current identity', () => {
    const presentations = [
      ['NORMAL', 'git-commit type-normal'],
      ['REVERSE', 'git-commit type-reverse'],
      ['HIGHLIGHT', 'git-commit type-highlight'],
      ['MERGE', 'git-commit type-merge'],
      ['CHERRY_PICK', 'git-commit type-cherry_pick'],
    ] as const
    // Repeat in reverse order with new identities: independently authored type
    // and class literals must remain current across separate one-commit requests.
    for (const [round, order] of [presentations, [...presentations].reverse()].entries()) {
      for (const [semantic] of order) for (const [visual, className] of order) {
        const id = `request-${round}-${semantic}-${visual}`
        // Deliberately exercise extension visuals beyond the parsed customType
        // union at the actual public positioned-input boundary.
        const commit = { ...publicGitGraphCommit(id, 0), type: semantic, customType: visual } as unknown as PositionedGitGraphCommit
        const svg = DefaultBackend.render(publicGitGraphScene([commit]), { seed: 0 })
        expect(svg).toContain(`<g class="${className}" data-id="${id}" data-branch="main" data-commit-type="${semantic}"${semantic === visual ? '' : ` data-visual-type="${visual}"`} data-role="node">`)
        expect(Object.isFrozen(commit)).toBe(false)
      }
    }
  })

  test('replays branch, merge, and cherry-pick semantics with deterministic generated IDs', () => {
    const parsed = parseGitGraph(GITGRAPH)
    expect(parsed.commits.map(commit => commit.id)).toEqual(['base', 'work', 'release', 'patch', 'merge', 'c5'])
    expect(parsed.commits.find(commit => commit.id === 'merge')).toMatchObject({ type: 'MERGE', customType: 'HIGHLIGHT', parents: ['release', 'work'] })
    expect(parsed.commits.at(-1)).toMatchObject({ source: 'cherry-pick', cherrySource: 'patch', parents: ['merge', 'patch'] })
    const generated = parseGitGraph('gitGraph\n  commit\n  commit')
    expect(generated.commits.map(commit => commit.id)).toEqual(['c0', 'c1'])
    const legacyMessage = parseGitGraph('gitGraph:\n  commit "legacy commit message"')
    expect(legacyMessage.commits[0]?.message).toBe('legacy commit message')
    expect(serializeGitGraph(legacyMessage)).toContain('commit msg:"legacy commit message"')
    expect(parseGitGraph('gitGraph\n  commit\n  commit')).toEqual(generated)
    const serialized = serializeGitGraph(parsed)
    expect(serializeGitGraph(parseGitGraph(serialized))).toBe(serialized)
    expect(parseGitGraph('gitGraph\n  accDescr {\n    Release topology\n  }\n  commit').accessibilityDescription).toBe('Release topology')
    const multilineA11y = parseGitGraph('gitGraph\n  accDescr {\n    Release topology\n    across branches\n  }\n  commit')
    expect(multilineA11y.accessibilityDescription).toBe('Release topology\nacross branches')
    expect(parseGitGraph(serializeGitGraph(multilineA11y))).toEqual(multilineA11y)
  })

  test('retains duplicate identities and diagnoses invalid replay instead of overwriting history', () => {
    expect(parseGitGraph('gitGraph\n  commit id:"same"\n  commit id:"same"').commits.map(c => c.id)).toEqual(['same', 'same#1'])
    expect(() => parseGitGraph('gitGraph\n  checkout missing')).toThrow(GitGraphParseError)
    expect(() => parseGitGraph('gitGraph\n  branch one\n  branch one')).toThrow(GitGraphParseError)
  })

  test('lays out deterministic branch lanes and materializes every parent relation', () => {
    const diagram = parseGitGraph(GITGRAPH)
    const first = layoutGitGraph(diagram)
    expect(layoutGitGraph(diagram)).toEqual(first)
    expect(first.edges).toHaveLength(diagram.commits.reduce((sum, commit) => sum + commit.parents.length, 0))
    expect(new Set(first.commits.map(commit => commit.lane)).size).toBe(3)
    expect(first.edges.some(edge => edge.kind === 'merge')).toBe(true)
    expect(first.edges.some(edge => edge.kind === 'cherry-pick')).toBe(true)

    const parsed = parseMermaid(GITGRAPH)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const rendered = layoutMermaid(parsed.value)
    const nodes = new Map(rendered.nodes.map(node => [node.id, node]))
    for (const group of rendered.groups)
      for (const member of group.members) {
        const node = nodes.get(member)!
        expect(node.x, `${group.id} contains ${member} left`).toBeGreaterThanOrEqual(group.x)
        expect(node.y, `${group.id} contains ${member} top`).toBeGreaterThanOrEqual(group.y)
        expect(node.x + node.w, `${group.id} contains ${member} right`).toBeLessThanOrEqual(group.x + group.w)
        expect(node.y + node.h, `${group.id} contains ${member} bottom`).toBeLessThanOrEqual(group.y + group.h)
      }
  })

  test('keeps implicit branch order monotone beyond nine branches', () => {
    const names = Array.from({ length: 12 }, (_, index) => `b${index + 1}`)
    const diagram = parseGitGraph(['gitGraph', '  commit id:"root"', ...names.map(name => `  branch ${name}`)].join('\n'))
    const implicit = diagram.branches.slice(1).map(branch => branch.order)
    expect(implicit.every((order, index) => index === 0 || order > implicit[index - 1]!)).toBe(true)
    expect(implicit.every(order => order > 0 && order < 1)).toBe(true)
    expect(layoutGitGraph(diagram).branches.map(branch => branch.name)).toEqual(['main', ...names])
  })

  test('sizes every direction for the displayed commit message, including rotation', () => {
    const message = 'A deliberately long release message '.repeat(8).trim()
    for (const direction of ['LR', 'TB', 'BT'] as const) {
      // Everything comes from the rendered SVG: the message's anchor point,
      // alignment, font size, rotation, and fitted textLength, and the canvas.
      const svg = renderMermaidSVG(`gitGraph ${direction}:\n  commit id:"x" msg:"${message}"`)
      const [, canvasW, canvasH] = svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/)!.map(Number)
      const tag = svg.match(/<text[^>]*class="git-commit-label"[^>]*>/)![0]
      const attr = (name: string) => tag.match(new RegExp(` ${name}="([^"]+)"`))?.[1]
      const [x, y, size, width] = ['x', 'y', 'font-size', 'textLength'].map(name => Number(attr(name)))
      const angle = Number(attr('transform')?.match(/rotate\(([-\d.]+)/)?.[1] ?? 0)
      const left = attr('text-anchor') === 'middle' ? -width! / 2 : 0
      // The glyph box: textLength wide, 1em above the baseline, 0.3em below it.
      const radians = (angle * Math.PI) / 180
      const corners = [
        [left, -size!],
        [left + width!, -size!],
        [left, 0.3 * size!],
        [left + width!, 0.3 * size!],
      ].map(([dx, dy]) => ({
        x: x! + dx! * Math.cos(radians) - dy! * Math.sin(radians),
        y: y! + dx! * Math.sin(radians) + dy! * Math.cos(radians),
      }))
      const box = {
        minX: Math.min(...corners.map(point => point.x)),
        minY: Math.min(...corners.map(point => point.y)),
        maxX: Math.max(...corners.map(point => point.x)),
        maxY: Math.max(...corners.map(point => point.y)),
      }
      expect({ direction, rotated: angle !== 0, inside: box.minX >= 0 && box.minY >= 0 && box.maxX <= canvasW! && box.maxY <= canvasH! }).toEqual({ direction, rotated: direction === 'LR', inside: true })
    }
  })

  // A turned commit label's pill was centred under its commit, so a long one
  // (official gitgraph.md#9's "cherry-picked MERGE into release") ran back
  // across its rail and over its commit. Measured on the rendered SVG of
  // every official LR example: no turned pill reaches a branch rail or a
  // commit mark.
  test('turned commit labels start beside their commit, clear of every rail and commit mark', () => {
    const findings: string[] = []
    for (const diagram of officialDiagrams().filter(d => d.id.startsWith('official/gitgraph:'))) {
      const svg = renderMermaidSVG(diagram.source)
      const num = (tag: string, name: string) => Number(tag.match(new RegExp(` ${name}="([^"]+)"`))?.[1])
      const rails = [...svg.matchAll(/<line class="git-branch-line"[^>]*>/g)].map(([tag]) => ({ x1: num(tag, 'x1'), y1: num(tag, 'y1'), x2: num(tag, 'x2'), y2: num(tag, 'y2'), reach: num(tag, 'stroke-width') / 2 }))
      // Each commit mark as its centre and reach: the farthest point of its
      // first shape (circle radius, rect corner or polygon vertex) plus half its outline.
      const marks = [...svg.matchAll(/<g class="git-commit[^"]*" data-id="([^"]+)"[^>]*>\s*(<[^>]+>)/g)].map(([, id, tag]) => {
        const outline = num(tag!, 'stroke-width') / 2
        if (tag!.startsWith('<circle')) return { id: id!, x: num(tag!, 'cx'), y: num(tag!, 'cy'), reach: num(tag!, 'r') + outline }
        const points = tag!.startsWith('<rect')
          ? [[num(tag!, 'x'), num(tag!, 'y')], [num(tag!, 'x') + num(tag!, 'width'), num(tag!, 'y') + num(tag!, 'height')]]
          : tag!.match(/points="([^"]+)"/)![1]!.trim().split(/\s+/).map(pair => pair.split(',').map(Number))
        const x = points.reduce((sum, [px]) => sum + px!, 0) / points.length, y = points.reduce((sum, [, py]) => sum + py!, 0) / points.length
        return { id: id!, x, y, reach: Math.max(...points.map(([px, py]) => Math.hypot(px! - x, py! - y))) + outline }
      })
      for (const [tag] of svg.matchAll(/<rect class="git-commit-label-background"[^>]*transform="rotate\([^"]+\)"[^>]*>/g)) {
        const [angle, cx, cy] = tag.match(/rotate\(([-\d.]+) ([-\d.]+) ([-\d.]+)\)/)!.slice(1).map(Number)
        const [x, y, w, h] = ['x', 'y', 'width', 'height'].map(name => num(tag, name))
        const t = (angle! * Math.PI) / 180
        // Sample the pill's area, turned about its anchor.
        const samples = Array.from({ length: 41 * 9 }, (_, k) => {
          const u = x! + (w! * (k % 41)) / 40 - cx!, v = y! + (h! * Math.floor(k / 41)) / 8 - cy!
          return { px: cx! + u * Math.cos(t) - v * Math.sin(t), py: cy! + u * Math.sin(t) + v * Math.cos(t) }
        })
        const label = `${diagram.id.replace(/.*#/, '#')} pill at ${cx},${cy}`
        for (const rail of rails) {
          const onRail = samples.some(({ px, py }) => px >= rail.x1 && px <= rail.x2 && Math.abs(py - rail.y1) <= rail.reach)
          if (onRail) findings.push(`${label} over the rail at y=${rail.y1}`)
        }
        for (const mark of marks) if (samples.some(({ px, py }) => Math.hypot(px - mark.x, py - mark.y) <= mark.reach)) findings.push(`${label} over commit ${mark.id}`)
      }
    }
    expect(findings).toEqual([])
  })

  // Every badge (branch name, tag, commit label) holds its text with equal
  // padding on both sides and its glyph band inside, and a commit's badges
  // stay off its own mark. The LR branch pill ended where its text ended, so
  // names sat on the right border; a tag's pill was 4px/6px off centre; a
  // TB/BT commit label's pill began 2px from its commit's centre and covered
  // the mark's right half. Read from the rendered SVG: each background rect
  // and the fitted text painted after it, in the frame they share.
  test.each(['LR', 'TB', 'BT'] as const)('%s badges centre their text and keep clear of their commit mark', direction => {
    const source = [
      `gitGraph ${direction}:`,
      '  commit id:"a" tag:"W"',
      '  branch x',
      '  commit id:"機能ブランチの説明" type:HIGHLIGHT tag:"v1.0.0-release-candidate-十"',
      '  branch feature/very-long-branch-name-x',
      '  commit',
      '  branch 機能ブランチ',
      '  commit tag:"🚀"',
      '  checkout main',
      '  merge 機能ブランチ id:"m" tag:"merged"',
    ].join('\n')
    const svg = renderMermaidSVG(source)
    const num = (tag: string, name: string) => Number(tag.match(new RegExp(` ${name}="([^"]+)"`))?.[1])
    const findings: string[] = []
    let badges = 0
    for (const [, group] of svg.matchAll(/<g class="git-(?:branch|commit)[^>]*>([\s\S]*?)<\/g>/g)) {
      const tags = [...group!.matchAll(/<[^>]+>/g)].map(([tag]) => tag)
      const mark = tags[0]!.startsWith('<circle') ? { x: num(tags[0]!, 'cx'), y: num(tags[0]!, 'cy'), reach: num(tags[0]!, 'r') + num(tags[0]!, 'stroke-width') / 2 } : undefined
      tags.forEach((rect, index) => {
        const kind = rect.match(/^<rect class="git-([a-z-]+)-background"/)?.[1]
        if (!kind) return
        // Its text is the next text painted (a branch's rail lies between).
        const at = tags.findIndex((tag, i) => i > index && tag.startsWith('<text')), text = tags[at]!
        const name = `${kind} ${group!.slice(group!.indexOf(text)).split('</text>')[0]!.replace(/<[^>]+>/g, '')}`
        expect(text.match(/transform="([^"]+)"/)?.[1], `${name} shares its pill's frame`).toBe(rect.match(/transform="([^"]+)"/)?.[1])
        badges++
        const [x, y, w, h] = ['x', 'y', 'width', 'height'].map(attr => num(rect, attr))
        const [tx, ty, dy, size, length] = ['x', 'y', 'dy', 'font-size', 'textLength'].map(attr => num(text, attr))
        const anchor = text.match(/text-anchor="([^"]+)"/)?.[1]
        // Text with wide or emoji glyphs is one centred fragment: the text's
        // anchored edge and the fragment's centre give its extent.
        const fragment = tags[at + 1]!.startsWith('<tspan') ? { x: num(tags[at + 1]!, 'x'), y: num(tags[at + 1]!, 'y') } : undefined
        const width = fragment ? (anchor === 'middle' ? 0 : 2 * Math.abs(fragment.x - tx!)) : length!
        const start = anchor === 'middle' ? (fragment?.x ?? tx!) - width / 2 : anchor === 'end' ? tx! - width : tx!
        const left = start - x!, right = x! + w! - (start + width)
        const baseline = fragment ? fragment.y : ty! + dy!
        if ((anchor !== 'middle' || !fragment) && Math.min(left, right) < 4) findings.push(`${direction} ${name}: padding ${left.toFixed(2)} left, ${right.toFixed(2)} right`)
        else if (Math.abs(left - right) > 0.5) findings.push(`${direction} ${name}: padding ${left.toFixed(2)} left, ${right.toFixed(2)} right`)
        if (baseline - 0.75 * size! < y! + 0.5 || baseline + 0.25 * size! > y! + h! - 0.5) findings.push(`${direction} ${name}: glyph band outside its pill`)
        if (!mark) return
        // The mark's centre in the pill's own (possibly turned) frame.
        const [angle, cx, cy] = rect.match(/rotate\(([-\d.]+) ([-\d.]+) ([-\d.]+)\)/)?.slice(1).map(Number) ?? [0, 0, 0]
        const t = (-angle! * Math.PI) / 180, u = mark.x - cx!, v = mark.y - cy!
        const px = cx! + u * Math.cos(t) - v * Math.sin(t), py = cy! + u * Math.sin(t) + v * Math.cos(t)
        const gap = Math.hypot(Math.max(x! - px, 0, px - x! - w!), Math.max(y! - py, 0, py - y! - h!))
        if (gap < mark.reach + 0.75) findings.push(`${direction} ${name}: pill over its commit mark (${gap.toFixed(2)} from its centre)`)
      })
    }
    expect(badges).toBe(13)
    expect(findings).toEqual([])
  })

  // TB/BT commit labels and tags run right of their commit toward the next
  // lane. The lane gap was sized from branch names alone, so a long message,
  // id or tag ran across the next lane's rail and commits (a merge's default
  // "merged branch develop into main" over develop's rail in BT), and a
  // connector bending beside a commit ran across its tag. Read from the
  // rendered SVG: every badge (commit label, tag, branch name) stays off other
  // branches' rails, other commits' marks, every connector and every other
  // badge.
  const LONG_TEXT_HISTORIES: ReadonlyArray<readonly [string, readonly string[]]> = [
    ['default merge message', ['commit id:"init"', 'commit type: HIGHLIGHT id:"hi"', 'branch develop', 'commit type: REVERSE id:"rev"', 'commit', 'checkout main', 'merge develop tag:"v1.0"', 'commit']],
    ['long ids and tags, three branches', ['commit id:"bootstrap-the-repository-layout"', 'branch feature', 'commit id:"add-the-very-long-feature-flag-plumbing" tag:"feature-preview-2026.12"', 'branch hotfix', 'commit id:"patch"', 'checkout main', 'merge feature id:"release-candidate-for-the-winter-train" tag:"v2.0.0-rc.1-long-tag"', 'merge hotfix']],
    ['five branches with merges and a cherry-pick', ['commit id:"a"', 'branch b1', 'commit id:"b1-long-commit-message-that-runs"', 'branch b2', 'commit id:"b2" tag:"a-rather-long-tag-name"', 'branch b3', 'commit id:"b3-another-long-commit-message"', 'branch b4', 'commit id:"b4"', 'checkout main', 'cherry-pick id:"b2"', 'merge b3 id:"merge-b3-with-a-long-message"', 'checkout b1', 'merge b4', 'checkout main', 'merge b1 tag:"done"']],
    ['custom messages', ['commit id:"x" msg:"a commit message written as a full sentence"', 'branch side', 'commit msg:"another message, long enough to cross a lane"', 'checkout main', 'commit msg:"third"', 'merge side']],
  ]
  describe.each(['TB', 'BT'] as const)('%s commit text stays off neighbouring lanes', direction => {
    test.each(LONG_TEXT_HISTORIES)('%s', (_name, history) => {
      const svg = renderMermaidSVG([`gitGraph ${direction}:`, ...history.map(line => `  ${line}`)].join('\n'))
      const num = (tag: string, name: string) => Number(tag.match(new RegExp(` ${name}="([^"]+)"`))?.[1])
      const rails = [...svg.matchAll(/<line class="git-branch-line" data-branch="([^"]+)"[^>]*>/g)].map(([tag, branch]) => ({ branch: branch!, a: [num(tag, 'x1'), num(tag, 'y1')] as const, b: [num(tag, 'x2'), num(tag, 'y2')] as const, reach: num(tag, 'stroke-width') / 2 }))
      const connectors = [...svg.matchAll(/<polyline class="git-edge[^"]*" points="([^"]+)"[^>]*stroke-width="([\d.]+)"[^>]*data-from="([^"]+)" data-to="([^"]+)"/g)].flatMap(([, points, width, from, to]) => {
        const p = points!.trim().split(/\s+/).map(pair => pair.split(',').map(Number) as [number, number])
        return p.slice(1).map((b, i) => ({ ends: [from!, to!], a: p[i]!, b, reach: Number(width) / 2 }))
      })
      interface Badge { owner: string; branch: string; x: number; y: number; w: number; h: number }
      const badges: Badge[] = [], marks: Array<{ id: string; x: number; y: number; reach: number }> = []
      for (const [, open, body] of svg.matchAll(/<g class="git-(?:branch|commit)[^"]*"([^>]*)>([\s\S]*?)<\/g>/g)) {
        const id = open!.match(/data-id="([^"]+)"/)![1]!, branch = open!.match(/data-branch="([^"]+)"/)![1]!
        const tags = [...body!.matchAll(/<[^>]+>/g)].map(([tag]) => tag)
        if (id.startsWith('branch:') === false) {
          const first = tags[0]!, outline = num(first, 'stroke-width') / 2
          marks.push(first.startsWith('<circle')
            ? { id, x: num(first, 'cx'), y: num(first, 'cy'), reach: num(first, 'r') + outline }
            : { id, x: num(first, 'x') + num(first, 'width') / 2, y: num(first, 'y') + num(first, 'height') / 2, reach: Math.hypot(num(first, 'width'), num(first, 'height')) / 2 + outline })
        }
        for (const rect of tags.filter(tag => /^<rect class="git-[a-z-]+-background"/.test(tag))) {
          const outline = num(rect, 'stroke-width') / 2
          badges.push({ owner: id, branch, x: num(rect, 'x') - outline, y: num(rect, 'y') - outline, w: num(rect, 'width') + 2 * outline, h: num(rect, 'height') + 2 * outline })
        }
      }
      // Distance from a segment to a badge's box.
      const gap = (a: readonly [number, number], b: readonly [number, number], box: Badge) => {
        let best = Infinity
        for (let k = 0; k <= 200; k++) {
          const px = a[0] + ((b[0] - a[0]) * k) / 200, py = a[1] + ((b[1] - a[1]) * k) / 200
          best = Math.min(best, Math.hypot(Math.max(box.x - px, 0, px - box.x - box.w), Math.max(box.y - py, 0, py - box.y - box.h)))
        }
        return best
      }
      const findings = badges.flatMap((badge, i) => [
        ...rails.filter(rail => rail.branch !== badge.branch && gap(rail.a, rail.b, badge) < rail.reach).map(rail => `${badge.owner} badge over the ${rail.branch} rail`),
        ...marks.filter(mark => mark.id !== badge.owner && Math.hypot(Math.max(badge.x - mark.x, 0, mark.x - badge.x - badge.w), Math.max(badge.y - mark.y, 0, mark.y - badge.y - badge.h)) < mark.reach).map(mark => `${badge.owner} badge over commit ${mark.id}`),
        ...connectors.filter(segment => gap(segment.a, segment.b, badge) < segment.reach).map(segment => `${badge.owner} badge over the ${segment.ends.join('->')} connector`),
        ...badges.slice(i + 1).filter(other => badge.x < other.x + other.w && other.x < badge.x + badge.w && badge.y < other.y + other.h && other.y < badge.y + badge.h).map(other => `${badge.owner} badge over ${other.owner} badge`),
      ])
      expect(badges.length).toBeGreaterThan(history.length / 2)
      expect(findings).toEqual([])
    })
  })

  // A connector leaving a commit bends 14-36px beside it, where the turned
  // label runs down and away; such a label runs down and back instead when
  // that side is free. In these official examples every turned pill crossed
  // by its usual side's connector has a free side: no pill touches a
  // connector or another pill.
  test.each(['#0', '#8', '#17', '#20'])('official gitgraph.md%s: turned commit labels keep clear of connectors and each other', id => {
    const svg = renderMermaidSVG(officialDiagrams().find(d => d.id === `official/gitgraph:gitgraph.md${id}`)!.source)
    const num = (tag: string, name: string) => Number(tag.match(new RegExp(` ${name}="([^"]+)"`))?.[1])
    const segments = [...svg.matchAll(/<polyline class="git-edge[^"]*" points="([^"]+)"[^>]*stroke-width="([\d.]+)"/g)].flatMap(([, points, width]) => {
      const p = points!.trim().split(/\s+/).map(pair => pair.split(',').map(Number) as [number, number])
      return p.slice(1).map((b, i) => ({ a: p[i]!, b, reach: Number(width) / 2 }))
    })
    const pills = [...svg.matchAll(/<rect class="git-commit-label-background"[^>]*transform="rotate\([^"]+\)"[^>]*>/g)].map(([tag]) => {
      const [angle, cx, cy] = tag.match(/rotate\(([-\d.]+) ([-\d.]+) ([-\d.]+)\)/)!.slice(1).map(Number)
      const [x, y, w, h] = ['x', 'y', 'width', 'height'].map(name => num(tag, name))
      const t = (angle! * Math.PI) / 180, turn = (u: number, v: number) => [cx! + u * Math.cos(t) - v * Math.sin(t), cy! + u * Math.sin(t) + v * Math.cos(t)] as const
      // Sampled area, and the corners in the pill's own frame for containment.
      const samples = Array.from({ length: 41 * 9 }, (_, k) => turn(x! + (w! * (k % 41)) / 40 - cx!, y! + (h! * Math.floor(k / 41)) / 8 - cy!))
      const contains = ([px, py]: readonly [number, number]) => {
        const u = (px - cx!) * Math.cos(t) + (py - cy!) * Math.sin(t) + cx!, v = -(px - cx!) * Math.sin(t) + (py - cy!) * Math.cos(t) + cy!
        return u > x! && u < x! + w! && v > y! && v < y! + h!
      }
      return { at: `${cx},${cy}`, samples, contains }
    })
    expect(pills.length).toBeGreaterThan(0)
    const near = ({ a, b, reach }: (typeof segments)[number], [px, py]: readonly [number, number]) => {
      const dx = b[0] - a[0], dy = b[1] - a[1], length = dx * dx + dy * dy, s = length ? Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / length)) : 0
      return Math.hypot(px - a[0] - s * dx, py - a[1] - s * dy) <= reach
    }
    const findings = pills.flatMap((pill, i) => [
      ...(segments.some(segment => pill.samples.some(point => near(segment, point))) ? [`pill at ${pill.at} over a connector`] : []),
      ...pills.slice(i + 1).filter(other => other.samples.some(pill.contains)).map(other => `pill at ${pill.at} over pill at ${other.at}`),
    ])
    expect(findings).toEqual([])
  })

  // Paint certification proves turned text and pills clear of later artwork
  // by their exact outlines. A label turned back keeps its outline clear: of
  // the branch label beside the first commit (#9), of a long label's text on
  // a lower lane (#11), and of the previous commit's turned label (#27). The
  // second turned-back label of #11, #27 and #28 was kept on its connector's
  // side while proof used axis-aligned boxes, which overlapped a neighbour.
  // The opaque tab is also what keeps an earlier branch or cherry-pick line
  // out from under a label (#9's dotted line under MERGE).
  test.each([['#9', 1], ['#11', 2], ['#27', 2], ['#28', 2]] as const)('official gitgraph.md%s: turned-back commit labels keep the render paint-certified', (id, turnedBack) => {
    const source = officialDiagrams().find(d => d.id === `official/gitgraph:gitgraph.md${id}`)!.source
    const rendered = withCertificationAsked('report', () => renderMermaidSVGWithReceipt(source))
    expect(rendered.svg.match(/class="git-commit-label-background"[^>]*transform="rotate\(-45 /g)).toHaveLength(turnedBack)
    expect(rendered.receipt.layoutCertification?.issues).toEqual([])
  })

  // An authored see-through label background is flattened over the diagram
  // background, so the tab still hides the cherry-pick line under MERGE.
  test.each(['rgba(255,255,255,0.3)', 'transparent'])('a commit label background of %s still covers the lines under its label', fill => {
    const source = officialDiagrams().find(d => d.id === 'official/gitgraph:gitgraph.md#9')!.source
    const rendered = withCertificationAsked('report', () => renderMermaidSVGWithReceipt(`%%{init: {'themeVariables': {'commitLabelBackground': '${fill}'}}}%%\n${source}`))
    expect(rendered.receipt.layoutCertification?.issues).toEqual([])
  })

  test('supports typed replay mutations and property edits without exposing mutable history', () => {
    const parsed = parseMermaid('gitGraph\n  commit id:"base"')
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const narrowed = asGitGraph(parsed.value)
    expect(narrowed).not.toBeNull()
    if (!narrowed) return
    const branch = mutate(narrowed, { kind: 'create_branch', name: 'feature', order: 3 })
    expect(branch.ok).toBe(true)
    if (!branch.ok) return
    const work = mutate(branch.value, { kind: 'append_commit', id: 'work', message: 'Build', type: 'HIGHLIGHT', tags: ['beta'] })
    expect(work.ok).toBe(true)
    if (!work.ok) return
    const main = mutate(work.value, { kind: 'checkout_branch', name: 'main' })
    expect(main.ok).toBe(true)
    if (!main.ok) return
    const merged = mutate(main.value, { kind: 'merge_branch', name: 'feature', id: 'merged' })
    expect(merged.ok).toBe(true)
    if (!merged.ok) return
    expect(asGitGraph(merged.value)!.body.commits.find(commit => commit.id === 'merged')!.parents).toEqual(['base', 'work'])
    expect(serializeMermaid(merged.value)).toContain('merge feature id:"merged"')
  })

  test('renders semantic commit identities, relation endpoints, and spatial terminal branch topology', () => {
    const svg = renderMermaidSVG(GITGRAPH, { embedFontImport: false })
    expect(svg).toContain('data-id="merge"')
    expect(svg).toContain('data-from="release" data-to="merge"')
    expect(svg).toContain('aria-roledescription="git graph"')
    expect(verifyNoExternalRefs(svg)).toEqual({ ok: true, refs: [] })
    const text = renderMermaidASCII(GITGRAPH)
    expect(text).toContain('main')
    expect(text).toContain('feature')
    expect(text).toContain('[Foundation]')
    expect(text).toContain('[merge]')

    const equalOrder = renderMermaidASCII(`gitGraph
  commit id:"base"
  branch "éclair" order:1
  commit id:"e"
  checkout main
  branch Zulu order:1
  commit id:"z"`)
    expect(equalOrder.indexOf('éclair')).toBeLessThan(equalOrder.indexOf('Zulu'))
    const parsed = parseMermaid(GITGRAPH)
    expect(parsed.ok).toBe(true)
    if (parsed.ok) expect(layoutMermaid(parsed.value, { regions: true }).regions!.filter(region => region.kind === 'node')).toHaveLength(6)
  })

  test('keeps semantic and visual commit types separate across repeated profiles and fresh request paints', () => {
    const source = `${GITGRAPH}
  branch integrated order:4
  commit id:"continued"
  checkout main
  merge integrated id:"normal-merge" type:NORMAL
  branch undo order:5
  commit id:"undo-work"
  checkout main
  merge undo id:"reverse-merge" type:REVERSE
  branch finished order:6
  commit id:"finished-work"
  checkout main
  merge finished id:"default-merge"
  commit id:"late" msg:"Late Ω & repeats"`
    // Repeated NORMAL and MERGE profiles deliberately have different identities,
    // branches and visual overrides. Expected attributes come from authored intent.
    const commits = [
      ['base', 'main', 'NORMAL', 'NORMAL', 'circle', '8'],
      ['work', 'feature', 'HIGHLIGHT', 'HIGHLIGHT', 'rect', undefined],
      ['release', 'main', 'REVERSE', 'REVERSE', 'circle', '8'],
      ['patch', 'patchline', 'NORMAL', 'NORMAL', 'circle', '8'],
      ['merge', 'main', 'MERGE', 'HIGHLIGHT', 'rect', undefined],
      ['c5', 'main', 'CHERRY_PICK', 'CHERRY_PICK', 'polygon', undefined],
      ['normal-merge', 'main', 'MERGE', 'NORMAL', 'circle', '8'],
      ['reverse-merge', 'main', 'MERGE', 'REVERSE', 'circle', '8'],
      ['default-merge', 'main', 'MERGE', 'MERGE', 'circle', '10'],
      ['late', 'main', 'NORMAL', 'NORMAL', 'circle', '8'],
    ] as const
    for (const [main, feature] of [['#224466', '#6688aa'], ['#884422', '#aa8866']] as const) {
      const svg = renderMermaidSVG(source, {
        security: 'strict', embedFontImport: false,
        mermaidConfig: { themeVariables: { git0: main, git1: feature } },
      })
      for (const [id, branch, semantic, visual, element, radius] of commits) {
        const attrs = `class="git-commit type-${visual.toLowerCase()}" data-id="${id}" data-branch="${branch}" data-commit-type="${semantic}"${semantic !== visual ? ` data-visual-type="${visual}"` : ''} data-role="node"`
        expect(svg).toContain(`<g ${attrs}>`)
        const body = svg.match(new RegExp(`<g ${attrs}>([\\s\\S]*?)<\\/g>`))?.[1]
        expect(body, id).toBeDefined()
        expect(body, id).toContain(`<${element} `)
        if (radius) expect(body, id).toContain(` r="${radius}"`)
        if (element === 'rect') expect(body, id).toContain('width="18" height="18"')
        if (branch === 'main') expect(body, id).toContain(`stroke="${main}"`)
        if (branch === 'feature') expect(body, id).toContain(`stroke="${feature}"`)
      }
      const relations = scanSvgStartTags(svg).map(tag => new Map(tag.attributes.map(attribute => [attribute.name, attribute.value])))
      for (const [kind, from, to] of [['parent', 'base', 'work'], ['merge', 'work', 'merge'], ['cherry-pick', 'patch', 'c5']]) {
        expect(relations.some(attributes => attributes.get('class') === `git-edge git-edge-${kind}`
          && attributes.get('data-from') === from && attributes.get('data-to') === to)).toBe(true)
      }
      expect(svg).toContain('Late Ω &amp; repeats')
      expect(verifyNoExternalRefs(svg)).toEqual({ ok: true, refs: [] })

    }
  })

  test('authored merge IDs remain visible while explicit commit messages and automatic merge labels retain their precedence', () => {
    for (const [merge, label] of [['merge feature id:"release-merge"', 'release-merge'], ['merge feature', 'merged branch feature into main']]) {
      const source = `gitGraph\n commit id:"base" msg:"Foundation"\n branch feature\n commit id:"work"\n checkout main\n ${merge}`
      const parsed = parseMermaid(source)
      if (!parsed.ok) throw new Error(JSON.stringify(parsed.error))
      const serialized = serializeMermaid(parsed.value)
      expect(serialized).toContain(merge!)
      expect(serialized).not.toContain('msg:"merged branch')
      for (const input of [source, serialized]) {
        expect(renderMermaidSVG(input)).toContain(`>${label}<`)
        const text = renderMermaidASCII(input)
        expect(text).toContain(`[${label}]`)
        expect(text).toContain('[Foundation]')
      }
    }
  })

  test('branch and tag text remains WCAG AA against its badge in every built-in palette', () => {
    for (const { inputName: name, colors: theme } of BUILTIN_PALETTE_DEFINITIONS) {
      const svg = renderMermaidSVG(GITGRAPH, { ...theme, embedFontImport: false })
      const pairs = [
        ...[...svg.matchAll(/<g class="git-branch"[^>]*>([\s\S]*?)<\/g>/g)].map(match => ({
          background: match[1]!.match(/<rect class="git-branch-label-background"[^>]*\sfill="([^"]+)"/)?.[1],
          text: match[1]!.match(/<text[^>]*class="git-branch-label"[^>]*\sfill="([^"]+)"/)?.[1],
        })),
        ...[...svg.matchAll(/<g class="git-commit[^>]*>([\s\S]*?)<\/g>/g)].flatMap(match => {
          const backgrounds = [...match[1]!.matchAll(/<rect class="git-tag-background"[^>]*\sfill="([^"]+)"/g)].map(item => item[1]!)
          const texts = [...match[1]!.matchAll(/<text[^>]*class="git-tag"[^>]*\sfill="([^"]+)"/g)].map(item => item[1]!)
          return texts.map((text, index) => ({ text, background: backgrounds[index] }))
        }),
      ]
      expect(pairs.length, `${name} branch/tag pairs`).toBeGreaterThan(0)
      for (const [index, pair] of pairs.entries()) {
        expect(pair.text, `${name} pair ${index} text`).toBeDefined()
        expect(pair.background, `${name} pair ${index} background`).toBeDefined()
        expect(contrastRatio(pair.text!, pair.background!), `${name} pair ${index} contrast`).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  test('wires GitGraph display/replay config and emits diagnostics for invalid values', () => {
    const source = 'gitGraph\n  commit id:"base"\n  branch feature\n  commit id:"work"'
    const hidden = renderMermaidSVG(source, { embedFontImport: false, mermaidConfig: { gitGraph: { showBranches: false, showCommitLabel: false } } })
    expect(hidden).not.toContain('git-branch-label')
    expect(hidden).not.toContain('git-commit-label')
    const diagnostics: string[] = []
    renderMermaidSVG(source, {
      embedFontImport: false,
      mermaidConfig: { gitGraph: { showBranches: 'yes' as never } },
      onConfigDiagnostic: diagnostic => diagnostics.push(diagnostic.field),
    })
    expect(diagnostics).toEqual(['gitGraph.showBranches'])
    const configuredAgent = parseMermaid('---\nconfig:\n  gitGraph:\n    mainBranchName: trunk\n---\ngitGraph\n  commit\n  branch docs\n  checkout trunk')
    expect(configuredAgent.ok && asGitGraph(configuredAgent.value)?.body.mainBranchName).toBe('trunk')
    const verified = verifyMermaid('---\nconfig:\n  gitGraph:\n    mysteryLane: 3\n---\ngitGraph\n  commit')
    expect(verified.warnings).toContainEqual(expect.objectContaining({ code: 'INEFFECTIVE_CONFIG', field: 'gitGraph.mysteryLane' }))
  })

  test.each([
    ['LR', false, true],
    ['TB', true, false],
    ['BT', false, false],
  ] as const)('GitGraph %s terminal visibility preserves tags, lane membership and relationships', (direction, showBranches, showCommitLabel) => {
    const source = `gitGraph ${direction}:
  commit id:"branch:main" msg:"Foundation"
  branch feature
  commit id:"work" tag:"v1"`
    const result = renderMermaidASCIIWithMeta(source, { colorMode: 'none', mermaidConfig: { gitGraph: { showBranches, showCommitLabel } } })
    const base = result.regions.find(region => region.kind === 'node' && region.id === 'branch:main')!
    expect(base.parentKind).toBe('lane')
    expect(base.parentId).not.toBe(base.id)
    const main = result.regions.find(region => region.kind === 'lane' && region.id === base.parentId)!
    expect(main.members).toEqual(['branch:main'])
    expect(main.projectedText).toBe(showBranches ? 'main' : undefined)
    expect(main.ownedCellSpans!.length > 0).toBe(showBranches)
    expect(base.projectedText).toBe(showCommitLabel ? '[Foundation]' : undefined)
    expect(result.ascii.includes('[Foundation]')).toBe(showCommitLabel)
    expect(result.ascii).toContain('[tag: v1]')
    const edge = result.regions.find(region => region.kind === 'edge')!
    expect(edge.ports?.map(port => port.nodeId)).toEqual(['branch:main', 'work'])
    expect(edge.ownedCellSpans!.length).toBeGreaterThan(0)
  })

  // The layout JSON names each branch as the drawing does, beside an authored
  // commit id that is the branch's generated id.
  test('GitGraph layout JSON names a branch beside a commit named as one as the SVG does', () => {
    const source = 'gitGraph\n  commit id:"branch:main"\n  commit'
    const parsed = parseMermaid(source)
    if (!parsed.ok) throw new Error('GitGraph parse failed')
    const groups = layoutMermaid(parsed.value).groups.map(group => group.id)
    const drawn = scanSvgStartTags(renderMermaidSVG(source)).filter(tag => tag.name === 'g' && decodedSvgAttributeValue(tag, 'data-role') === 'group').map(tag => decodedSvgAttributeValue(tag, 'data-id'))
    expect({ groups, drawn }).toEqual({ groups: ['branch:main#1'], drawn: ['branch:main#1'] })
  })

  // A connector travelling along a lane past another commit reads as passing
  // through it (a merge drawn through `hotfix` claims the wrong history), and
  // two connectors drawn on one line cannot be told apart. Generated
  // histories, in every direction, with and without parallel commits: every
  // connector joins its own two commits, passes no other commit, and shares
  // collinear ink with another connector only as a trunk leaving or entering
  // a commit both join; the layout certificate agrees.
  describe('connector routes', () => {
    type Point = { x: number; y: number }
    const distance = (p: Point, a: Point, b: Point) => {
      const dx = b.x - a.x, dy = b.y - a.y, length2 = dx * dx + dy * dy
      const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length2))
      return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy)
    }
    /** Collinear overlap (longer than a pixel) of two axis-aligned segments. */
    const overlap = (a1: Point, a2: Point, b1: Point, b2: Point): [Point, Point] | undefined => {
      for (const [u, v] of [['x', 'y'], ['y', 'x']] as const) {
        // Segments running along u at the same v.
        if (a1[v] !== a2[v] || b1[v] !== b2[v] || a1[v] !== b1[v] || a1[u] === a2[u] || b1[u] === b2[u]) continue
        const low = Math.max(Math.min(a1[u], a2[u]), Math.min(b1[u], b2[u])), high = Math.min(Math.max(a1[u], a2[u]), Math.max(b1[u], b2[u]))
        if (high - low > 1) return [{ ...a1, [u]: low }, { ...a1, [u]: high }]
      }
      return undefined
    }

    function routeFailures(positioned: PositionedGitGraphDiagram): string[] {
      const failures: string[] = []
      const commitById = new Map(positioned.commits.map(commit => [commit.id, commit]))
      for (const edge of positioned.edges) {
        const name = `${edge.from}->${edge.to}`
        const from = commitById.get(edge.from)!, to = commitById.get(edge.to)!
        if (edge.points[0]!.x !== from.x || edge.points[0]!.y !== from.y || edge.points.at(-1)!.x !== to.x || edge.points.at(-1)!.y !== to.y) failures.push(`${name} does not join its commits`)
        for (const [a, b] of segments(edge.points)) {
          if (a.x !== b.x && a.y !== b.y) failures.push(`${name} has a diagonal segment`)
          // Commit marks reach 10px from their centre.
          for (const commit of positioned.commits) if (commit.id !== edge.from && commit.id !== edge.to && distance(commit, a, b) <= 10) failures.push(`${name} passes ${commit.id}`)
        }
      }
      positioned.edges.forEach((edge, i) => {
        for (const other of positioned.edges.slice(i + 1)) {
          const trunks = [edge.from, edge.to].filter(id => id === other.from || id === other.to).map(id => trunk(edge, other, id))
          for (const [a1, a2] of segments(edge.points))
            for (const [b1, b2] of segments(other.points)) {
              const run = overlap(a1, a2, b1, b2)
              if (run && !trunks.some(path => run.every(end => segments(path).some(([p, q]) => distance(end, p, q) < 0.5)))) failures.push(`${edge.from}->${edge.to} runs along ${other.from}->${other.to}`)
            }
        }
      })
      return failures
    }

    /** Ink two connectors share from a commit both join: the same path from
     *  it until they part, so a fork or a join is one trunk, not two lines. */
    function trunk(a: PositionedGitGraphDiagram['edges'][number], b: PositionedGitGraphDiagram['edges'][number], commit: string): Point[] {
      const walk = (edge: typeof a) => {
        const points = edge.from === commit ? edge.points : [...edge.points].reverse()
        // One point per pixel of path length, so a shared prefix compares
        // pixel by pixel whatever the vertices.
        const out: Point[] = []
        let carried = 0
        for (const [p, q] of segments(points)) {
          const length = Math.hypot(q.x - p.x, q.y - p.y)
          for (let s = carried; s < length; s++) out.push({ x: p.x + ((q.x - p.x) * s) / length, y: p.y + ((q.y - p.y) * s) / length })
          carried = length === 0 ? carried : (Math.ceil(length - carried) + carried) - length
        }
        out.push(points.at(-1)!)
        return out
      }
      const p = walk(a), q = walk(b)
      let n = 1
      while (n < p.length && n < q.length && Math.abs(p[n]!.x - q[n]!.x) < 0.5 && Math.abs(p[n]!.y - q[n]!.y) < 0.5) n++
      return p.slice(0, Math.max(2, n))
    }
    const segments = (points: readonly Point[]) => points.slice(1).map((point, i) => [points[i]!, point] as const)

    const OPS = ['commit', 'branch', 'checkout', 'merge', 'cherry-pick'] as const
    /** Replay generated operations, keeping only statements the parser accepts. */
    function history(ops: ReadonlyArray<{ op: (typeof OPS)[number]; pick: number }>): string[] {
      const lines = ['commit id: "k0"']
      const branches = ['main']
      let commits = 1
      for (const { op, pick } of ops) {
        const commitIds = Array.from({ length: commits }, (_, i) => `k${i}`)
        const candidate = op === 'commit' ? `commit id: "k${commits}"`
          : op === 'branch' ? `branch b${branches.length}`
          : op === 'checkout' ? `checkout ${branches[pick % branches.length]}`
          : op === 'merge' ? `merge ${branches[pick % branches.length]} id: "m${lines.length}"`
          : `cherry-pick id: "${commitIds[pick % commitIds.length]}"`
        try {
          parseGitGraph(['gitGraph', ...lines, candidate].join('\n'))
        } catch {
          continue
        }
        lines.push(candidate)
        if (op === 'commit') commits++
        if (op === 'branch') branches.push(`b${branches.length}`)
      }
      return lines
    }

    test('no connector passes a commit or runs along another connector', () => {
      fc.assert(
        fc.property(fc.array(fc.record({ op: fc.constantFrom(...OPS), pick: fc.nat({ max: 40 }) }), { minLength: 4, maxLength: 28 }), ops => {
          const body = history(ops)
          for (const direction of ['LR', 'TB', 'BT'] as const) {
            const diagram = parseGitGraph([`gitGraph ${direction}:`, ...body].join('\n'))
            for (const parallelCommits of [false, true]) {
              const positioned = layoutGitGraph(diagram, { parallelCommits })
              expect(routeFailures(positioned), `${direction} parallel=${parallelCommits}\n${body.join('\n')}`).toEqual([])
              expect(positioned.uncertifiedLayout, `${direction} parallel=${parallelCommits}`).toBeUndefined()
            }
          }
        }),
        fcParameters({
          numRuns: 60,
          // The reported history: develop's merge ran along main through
          // `hotfix`; the cherry-pick ran along the feature lane through f2
          // and shared a vertical with the f2 -> m1 merge.
          examples: [[[
            { op: 'branch', pick: 0 }, { op: 'commit', pick: 0 }, { op: 'branch', pick: 0 }, { op: 'commit', pick: 0 }, { op: 'commit', pick: 0 },
            { op: 'checkout', pick: 1 }, { op: 'merge', pick: 2 }, { op: 'checkout', pick: 0 }, { op: 'cherry-pick', pick: 2 }, { op: 'commit', pick: 0 }, { op: 'merge', pick: 1 },
          ]], [[
            // A branch merged before it left its lane runs along main past k1, k2.
            { op: 'branch', pick: 0 }, { op: 'checkout', pick: 0 }, { op: 'commit', pick: 0 }, { op: 'commit', pick: 0 }, { op: 'merge', pick: 1 },
          ]], [[
            // Four branches forking from one commit share one trunk.
            ...[1, 2, 3, 4].flatMap(() => [{ op: 'branch' as const, pick: 0 }, { op: 'commit' as const, pick: 0 }, { op: 'checkout' as const, pick: 0 }]),
          ]]],
        }),
      )
    })

    test('the layout certificate names a connector through a commit or along another', () => {
      // Hand-drawn routes the old router produced: the merge into c8 runs
      // along main through hotfix; the cherry-pick shares the f2 merge's column.
      const commits = [
        { id: 'f1', lane: 2, x: 100, y: 200 }, { id: 'f2', lane: 2, x: 200, y: 200 }, { id: 'm1', lane: 1, x: 300, y: 100 },
        { id: 'pick', lane: 0, x: 400, y: 0 }, { id: 'hotfix', lane: 0, x: 500, y: 0 }, { id: 'c8', lane: 0, x: 600, y: 0 },
      ]
      const edges = [
        { from: 'm1', to: 'c8', kind: 'merge' as const, points: [{ x: 300, y: 100 }, { x: 450, y: 100 }, { x: 450, y: 0 }, { x: 600, y: 0 }] },
        { from: 'f2', to: 'm1', kind: 'merge' as const, points: [{ x: 200, y: 200 }, { x: 250, y: 200 }, { x: 250, y: 100 }, { x: 300, y: 100 }] },
        { from: 'f1', to: 'pick', kind: 'cherry-pick' as const, points: [{ x: 100, y: 200 }, { x: 250, y: 200 }, { x: 250, y: 0 }, { x: 400, y: 0 }] },
      ]
      const found = gitGraphRouteViolations(commits, edges).map(violation => [violation.kind, ...violation.targets])
      expect(found).toContainEqual(['edgeThroughNode', 'm1->c8', 'hotfix'])
      expect(found).toContainEqual(['edgeThroughNode', 'f1->pick', 'f2'])
      expect(found).toContainEqual(['collinearEdges', 'f2->m1', 'f1->pick'])
      const verify = verifyMermaid('gitGraph\n  commit id:"c1"\n  branch develop\n  commit id:"d1"\n  branch feature/login\n  commit id:"f1"\n  commit id:"f2"\n  checkout develop\n  merge feature/login id:"m1"\n  checkout main\n  cherry-pick id:"f1"\n  commit id:"hotfix"\n  merge develop id:"c8"')
      expect(verify.warnings.filter(warning => warning.code === 'LAYOUT_UNCERTIFIED')).toEqual([])
    })

    test('a route crossing several commits reports the first in document order across the bucket limit', () => {
      // From the middle of one cell to another, entirely within one row.
      for (const last of [4095, 4096]) {
        const end = 32 + 64 * last
        const commits = [
          { id: 'a', lane: 0, x: 32, y: 32 },
          { id: 'first', lane: 0, x: end - 64, y: 32 },
          { id: 'second', lane: 0, x: 96, y: 32 },
          { id: 'b', lane: 0, x: end, y: 32 },
        ]
        const edge = { from: 'a', to: 'b', kind: 'parent' as const, points: [{ x: 32, y: 32 }, { x: end, y: 32 }] }
        expect(gitGraphRouteViolations(commits, [edge])).toEqual([
          { kind: 'edgeThroughNode', targets: ['a->b', 'first'], detail: 'a->b passes commit first' },
        ])
      }
    })

    // Geometry too large to bucket (here a 1e20 label font size) must neither
    // hang the index nor hide a crossing from it (review of #611: bucket
    // indices beyond 2^53 never advanced).
    test('route checks stay exact and finite for unbucketable geometry', () => {
      // The same picture bucketed (1e4) and unbucketable (1e20).
      for (const far of [1e4, 1e20]) {
        const commits = [
          { id: 'a', lane: 0, x: 0, y: 0 }, { id: 'mid', lane: 0, x: far / 2, y: 0 }, { id: 'b', lane: 0, x: far, y: 0 },
          { id: 'c', lane: 1, x: far / 4, y: 100 }, { id: 'd', lane: 1, x: (3 * far) / 4, y: 100 },
        ]
        const edges = [
          { from: 'a', to: 'b', kind: 'parent' as const, points: [{ x: 0, y: 0 }, { x: far, y: 0 }] },
          { from: 'c', to: 'd', kind: 'merge' as const, points: [{ x: far / 4, y: 100 }, { x: far / 4, y: 0 }, { x: (3 * far) / 4, y: 0 }, { x: (3 * far) / 4, y: 100 }] },
        ]
        const found = gitGraphRouteViolations(commits, edges).map(violation => [violation.kind, ...violation.targets])
        expect(found, String(far)).toContainEqual(['edgeThroughNode', 'a->b', 'mid'])
        expect(found, String(far)).toContainEqual(['collinearEdges', 'a->b', 'c->d'])
      }
      // The render is refused, by layout certification or, once the label's
      // tab holds its whole text box on the canvas, by the Scene size limit.
      expect(() => renderMermaidSVG('gitGraph\ncommit', { mermaidConfig: { themeVariables: { commitLabelFontSize: 1e20 } } } as never)).toThrow(/No certified layout|must not exceed 1000000 user units/)
    })

    // Routing and certification check each connector against nearby commits
    // and connectors only. Scanning every commit and every earlier connector
    // took 17 s for a 5,000-commit linear history (0.18 s before routing).
    test.each([
      ['a linear history', (n: number) => Array.from({ length: n }, (_, i) => `  commit id:"c${i}"`)],
      ['a long branch merged back', (n: number) => ['  commit id:"root"', '  branch feature', ...Array.from({ length: n }, (_, i) => `  commit id:"f${i}"`), '  checkout main', '  merge feature id:"m"']],
    ] as const)('routes and certifies %s in near-linear time', (_name, statements) => {
      expectNearLinearGrowth('gitgraph routing', n => {
        const layout = layoutGitGraph(parseGitGraph(['gitGraph', ...statements(n)].join('\n')))
        expect(layout.edges.length).toBeGreaterThanOrEqual(n - 1)
      }, 4_000)
    })
  })

  test('preserves deterministic commit and parent counts under generated linear histories', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 20 }), length => {
        const source = ['gitGraph', ...Array.from({ length }, () => '  commit')].join('\n')
        const first = parseGitGraph(source)
        const second = parseGitGraph(source)
        expect(second).toEqual(first)
        expect(first.commits.map(commit => commit.id)).toEqual(Array.from({ length }, (_, index) => `c${index}`))
        expect(first.commits.reduce((sum, commit) => sum + commit.parents.length, 0)).toBe(length - 1)
      }),
      fcParameters({ numRuns: 30, seed: 1601 }),
    )
  })
})
