import { mutate, parseRegisteredMermaid, renderMermaidASCII, renderMermaidSVG, serializeMermaid, verifyMermaid } from '../agent/core.ts'
import { describe, expect, test } from 'bun:test'
import { parseWardleyBody, renderWardley, mutateWardley } from '../agent/wardley-body.ts'
import { layoutWardley } from '../wardley/layout.ts'
import { startUpstreamMermaid } from './helpers/upstream-mermaid.ts'
import { scanSvgStartTags } from '../svg-structure.ts'
import { renderMermaidPNG } from '../agent/png.ts'
import { decodePng } from './helpers/png-pixels.ts'
import { resolveStyleStackWithFace } from '../scene/style-registry.ts'
import { resolveRenderStyle } from '../styles.ts'
import type { RenderOptions } from '../types.ts'
import { extractOfficialCorpus } from '../../eval/shared/official-fences.ts'

const source = `wardley-beta
title Platform evolution
anchor Customer [0.95, 0.1]
component Service [0.6, 0.5] label [-12, 8] (build) inertia
component Power [0.2, 0.8]
pipeline Service {
  component Custom [0.3]
  component Utility [0.7]
}
Customer -> Service
Service +<> -.-> Power ;delivery
evolve Service 0.9
note "Keep all note text" [0.3, 0.4]
annotations [0.1, 0.8]
annotation 1, [0.4, 0.7] "Adopt utility"
accelerator Demand [0.7, 0.2]
deaccelerator Risk [0.3, 0.6]
`
describe('Wardley source and geometry', () => {
  test('pipeline children and groups cannot overwrite authored generated-looking names', async () => {
    const upstream = startUpstreamMermaid()
    try {
      for (const [declaration, reserved] of [
        ['component Service_Custom [0.2,0.9]', ['Service_Custom']],
        ['component Service_Custom [0.2,0.9]\ncomponent "Service_Custom#1" [0.1,0.7]', ['Service_Custom', 'Service_Custom#1']],
      ] as const) {
        const input = `wardley-beta\ncomponent Service [0.8,0.3]\n${declaration}\ncomponent "pipeline:Service" [0.3,0.8]\npipeline Service {\n component Custom [0.4]\n}\nService -> Service_Custom\nService -> Custom`
        const body = parseWardleyBody(input)
        expect(body.nodes.find(node => node.id === 'Service_Custom')).toMatchObject({ label: 'Service_Custom', x: 90, y: 20, className: 'component' })
        const child = body.nodes.find(node => node.label === 'Custom')!
        expect(child).toMatchObject({ x: 40, y: 80, inPipeline: true, className: 'pipeline-component' })
        expect(reserved).not.toContain(child.id)
        expect(new Set(body.nodes.map(node => node.id)).size).toBe(body.nodes.length)
        expect(body.pipelines).toEqual([{ nodeId: 'Service', componentIds: [child.id] }])
        expect(body.links.map(link => [link.source, link.target])).toEqual([['Service', 'Service_Custom'], ['Service', child.id]])
        expect(parseWardleyBody(renderWardley(body))).toEqual(body)
        expect(await upstream.publicAccepts(renderWardley(body))).toBe(true)
        const parsed = parseRegisteredMermaid(input)
        if (!parsed.ok || parsed.value.body.kind !== 'wardley') throw new Error('Expected typed Wardley')
        const layout = layoutWardley(parsed.value.body)
        expect(layout.pipelines[0]!.id).not.toBe('pipeline:Service')
        expect(parsed.value.source.groups.has(layout.pipelines[0]!.id)).toBe(true)
        const svg = renderMermaidSVG(parsed.value)
        const ids = scanSvgStartTags(svg).flatMap(tag => tag.attributes.filter(attr => attr.name === 'data-id').map(attr => attr.value))
        expect(new Set(ids).size).toBe(ids.length)
        expect(renderMermaidASCII(parsed.value)).toContain('Service_Custom')
        const renamedTitle = mutate(parsed.value, { kind: 'set_title', title: 'Still complete' })
        if (!renamedTitle.ok || renamedTitle.value.body.kind !== 'wardley') throw new Error('Expected unchanged component identities')
        expect(renamedTitle.value.body.nodes).toEqual(body.nodes)
        expect(parseWardleyBody(serializeMermaid(renamedTitle.value))).toEqual(renamedTitle.value.body)
        const removed = mutateWardley(body, { kind: 'remove_component', id: 'Service_Custom' })
        if (!removed.ok) throw new Error(removed.error.message)
        expect(removed.value.nodes.some(node => node.label === 'Custom')).toBe(true)
        expect(removed.value.links).toHaveLength(1)
        expect(parseWardleyBody(renderWardley(removed.value))).toEqual(removed.value)
      }
    } finally { upstream.close() }
  })

  test('pipeline scopes disambiguate underscores and retain repeated declarations', () => {
    const input = 'wardley-beta\ncomponent A [0.8,0.3]\ncomponent A_B [0.6,0.5]\npipeline A {\n component B_C [0.2]\n}\npipeline A_B {\n component C [0.7]\n}\npipeline A {\n component Another [0.4]\n component B_C [0.25]\n}'
    const body = parseWardleyBody(input)
    expect(body.nodes.filter(node => node.inPipeline).map(node => [node.label, node.x, node.y])).toEqual([['B_C', 25, 80], ['C', 70, 60], ['Another', 40, 80]])
    expect(new Set(body.pipelines.flatMap(pipeline => pipeline.componentIds)).size).toBe(3)
    expect(body.pipelines.map(pipeline => pipeline.componentIds.length)).toEqual([2, 1])
    expect(parseWardleyBody(renderWardley(body))).toEqual(body)
    const changed = mutateWardley(body, { kind: 'add_component', id: 'New', x: 45, y: 30 })
    expect(changed.ok).toBe(true)
    if (!changed.ok) throw new Error(changed.error.message)
    expect(changed.value.nodes.find(node => node.id === 'New')).toMatchObject({ label: 'New', x: 45, y: 30 })
    expect(parseWardleyBody(renderWardley(changed.value))).toEqual(changed.value)
  })

  test('public Scene validation retains an inertial component and all of its owned artwork', () => {
    expect(verifyMermaid(source).ok).toBe(true)
    const svg = renderMermaidSVG(source)
    expect(svg).toContain('data-id="Service"')
    expect(svg).toContain('data-strategy="build"')
    expect(svg).toContain('Adopt utility')
  })

  test('canonical maps retain every builder value through the pinned public Mermaid parser', async () => {
    const upstream = startUpstreamMermaid()
    try {
      const body = parseWardleyBody(source)
      const { kind: _kind, title: _title, accessibilityTitle: _accTitle, accessibilityDescription: _accDescr, ...expected } = body
      const actual = await upstream.project(renderWardley(body), diagram => diagram.db.getWardleyData())
      expect(actual).toEqual({ ok: true, value: JSON.parse(JSON.stringify(expected)) })
      const edited = mutateWardley(body, { kind: 'add_note', text: '%%{init: {}}%%\nKeep all text', x: 20, y: 30 })
      if (!edited.ok) throw new Error(edited.error.message)
      const notes = await upstream.project(renderWardley(edited.value), diagram => diagram.db.getWardleyData().notes)
      expect(notes).toEqual({ ok: true, value: edited.value.notes })
    } finally { upstream.close() }
  })
  test('retains coordinates, pipelines, decorators, text and movement through writing', () => {
    const body = parseWardleyBody(source)
    expect(body.nodes.map(node => [node.id, node.x, node.y])).toEqual([['Customer', 10, 95], ['Service', 50, 60], ['Power', 80, 20], ['Service_Custom', 30, 60], ['Service_Utility', 70, 60]])
    expect(body.nodes[1]).toMatchObject({ labelOffsetX: -12, labelOffsetY: 8, sourceStrategy: 'build', inertia: true })
    expect(body.pipelines).toEqual([{ nodeId: 'Service', componentIds: ['Service_Custom', 'Service_Utility'] }])
    expect(body.links[1]).toEqual({ source: 'Service', target: 'Power', dashed: true, label: 'delivery', flow: 'bidirectional' })
    expect(body.annotations).toEqual([{ number: 1, coordinates: [{ x: 70, y: 40 }], text: 'Adopt utility' }])
    expect(parseWardleyBody(renderWardley(body))).toEqual(body)
    const layout = layoutWardley(body)
    const customer = layout.nodes.find(node => node.id === 'Customer')!, power = layout.nodes.find(node => node.id === 'Power')!
    expect(customer.x).toBeLessThan(power.x)
    expect(customer.y).toBeLessThan(power.y)
    expect(layout.pipelines[0]!.members).toEqual(['Service_Custom', 'Service_Utility'])
    expect(layout.labels.map(label => label.text)).toContain('Keep all note text')
  })
  test('moving a pipeline parent keeps child visibility and evolution targets coherent', () => {
    const body = parseWardleyBody(source), before = JSON.stringify(body)
    const moved = mutateWardley(body, { kind: 'set_component_position', id: 'Service', x: 55, y: 65 })
    if (!moved.ok) throw new Error(moved.error.message)
    expect(moved.value.nodes.filter(node => node.id.startsWith('Service')).map(node => [node.id, node.x, node.y])).toEqual([['Service', 55, 65], ['Service_Custom', 30, 65], ['Service_Utility', 70, 65]])
    expect(moved.value.trends).toEqual([{ nodeId: 'Service', targetX: 90, targetY: 65 }])
    expect(mutateWardley(body, { kind: 'set_component_position', id: 'Service_Custom', x: 50, y: 20 }).ok).toBe(false)
    expect(mutateWardley(body, { kind: 'set_component_position', id: 'Service', x: 101, y: 20 }).ok).toBe(false)
    expect(JSON.stringify(body)).toBe(before)
  })
  test('keeps authored annotation placement and negative label offsets inside the complete canvas', () => {
    const body = parseWardleyBody(source.replace('label [-12, 8]', 'label [-900, -600]'))
    const layout = layoutWardley(body), service = layout.nodes.find(node => node.id === 'Service')!
    const legend = layout.labels.find(label => label.id === 'annotation-text:0')!
    expect(legend.text).toBe('1. Adopt utility')
    expect(legend.x).toBeCloseTo(layout.plot.x + layout.plot.width * 0.8)
    expect(legend.y).toBeCloseTo(layout.plot.y + layout.plot.height * 0.9)
    expect(layout.labels.find(label => label.id === 'strategy:Service')?.text).toBe('[build]')
    expect(service.x - 900 - service.block.width / 2).toBeGreaterThanOrEqual(0)
    expect(service.y - 600 - service.block.height / 2).toBeGreaterThanOrEqual(0)
    expect(layout.width).toBeGreaterThan(900)
    expect(layout.height).toBeGreaterThan(600)
  })
  test('quoted mutation text cannot become a preprocessor directive or new statement', () => {
    const body = parseWardleyBody('wardley-beta\ncomponent A [0.5,0.5]')
    const edited = mutateWardley(body, { kind: 'add_note', text: '%%{init: {}}%%\ncomponent Injected', x: 30, y: 40 })
    if (!edited.ok) throw new Error(edited.error.message)
    expect(renderWardley(edited.value)).not.toContain('%%{')
    expect(parseWardleyBody(renderWardley(edited.value)).notes).toEqual([{ text: '%%{init: {}}%%\ncomponent Injected', x: 30, y: 40 }])
  })
})

// wardley.md#18 printed "evolution 55.00000000000001%": the map stores
// fractions times 100, and terminal output printed the float noise.
test('Wardley terminal percentages print the authored values', () => {
  const source = 'wardley-beta\nevolution Genesis@0.25 -> Custom@0.55 -> Product@0.75 -> Commodity@1.0\ncomponent "Auth Service" [0.55, 0.55] (outsource)\ncomponent Db [0.125, 0.07]\nevolve "Auth Service" 0.85\nnote "Pivot" [0.55, 0.3]\naccelerator "Cloud" [0.55, 0.85]'
  for (const useAscii of [true, false]) {
    const text = renderMermaidASCII(source, { useAscii })
    for (const shown of ['Custom <= 55%', 'Auth Service [visibility 55%, evolution 55%]', 'Db [visibility 12.5%, evolution 7%]', '-> 85% evolution', 'Note [55%, 30%]', 'Accelerator Cloud [55%, 85%]']) expect(text).toContain(shown)
    expect(text).not.toMatch(/\d\.\d{6,}/)
  }
})

// Text placement may adapt; authored map coordinates may not.
test('Wardley separates ordinary dense component captions without changing map coordinates', () => {
  const body = parseWardleyBody(['wardley-beta', ...Array.from({ length: 30 }, (_, i) => `component Component${i} [${0.1 + Math.floor(i / 10) * 0.35}, ${0.05 + i % 10 * 0.1}]`)].join('\n')), chart = layoutWardley(body)
  for (const node of chart.nodes) {
    expect(node.x).toBeCloseTo(chart.plot.x + node.node.x! / 100 * chart.plot.width)
    expect(node.y).toBeCloseTo(chart.plot.y + (1 - node.node.y! / 100) * chart.plot.height)
    expect(node.label?.text).toBe(node.node.label)
  }
  for (let i = 0; i < chart.nodes.length; i++) for (let j = i + 1; j < chart.nodes.length; j++) {
    const a = chart.nodes[i]!.label!, b = chart.nodes[j]!.label!
    expect(Math.abs(a.x - b.x) < (a.block.width + b.block.width) / 2 && Math.abs(a.y - b.y) < (a.block.height + b.block.height) / 2).toBe(false)
  }
  expect(chart.nodes.some(node => node.leader?.length === 2)).toBe(true)
  const svg = renderMermaidSVG(renderWardley(body))
  expect(svg).toContain('data-id="Component29"')
  expect(svg).not.toContain('NaN')
})

// Every Wardley label (axis and stage labels, component captions, sourcing
// tags, notes, annotation numbers and legend, forces, dependency labels) is
// clear of every other label, of other components' marks, and of every line
// that does not belong to it: dependencies and evolution arrows belong to
// their components (and a dependency label to its own route), a leader to its
// component, pipeline frames, the axes and the dashed stage boundaries to
// none. A stage boundary is the map's grid: it breaks behind text, and only
// there (#6's "New Platform", #15's "[2]" and #18's captions, legend and
// "[outsource]" tag were struck through). Official wardley.md #15 hid "Commodity" under the annotation
// legend; #18 ran leaders through notes and a "[buy]" tag and "Mobile App" ->
// "API Gateway" through the authored "Web App" caption; the pipeline frame
// ran through the authored "Service" caption. Authored offsets and component
// coordinates stay exact; dependencies turn around authored captions. The
// high-contrast look's larger labels claim more of the map. No dependency or
// evolution arrow passes through the mark of a component it does not attach
// to, and no leader meets another component's line: authored points in line
// drew #5's Customer -> Service through Business, #18's Customer -> "Web App"
// through "Mobile App" and "API Gateway" -> Database through "Auth Service",
// and a pipeline's evolution arrow through its own Utility member.
test('Wardley labels and lines are clear of labels, marks and lines that do not belong to them', () => {
  for (const [example, text] of [
    ...extractOfficialCorpus().filter(fence => fence.family === 'wardley').map(fence => [fence.id, fence.source] as const),
    ['authored offset on a passing dependency', 'wardley-beta\ncomponent A [0.80, 0.85]\ncomponent B [0.75, 0.80] label [-60, 10]\ncomponent C [0.70, 0.65]\nA -> C\nA -> B'],
    ['authored caption across its pipeline frame', source],
    ['evolution along its pipeline (docs/diagram-families.md)', 'wardley-beta\ntitle Platform evolution\nanchor Customer [0.95, 0.1]\ncomponent Service [0.6, 0.5]\npipeline Service {\n  component Custom [0.3]\n  component Utility [0.7]\n}\nCustomer -> Service\nevolve Service 0.9'],
    ['a dependency along a row of marks in line', 'wardley-beta\ncomponent A [0.9, 0.1]\ncomponent B [0.7, 0.3]\ncomponent C [0.5, 0.5]\ncomponent D [0.3, 0.7]\ncomponent E [0.1, 0.9]\nA -> E\nA -> B'],
    ['evolution along three pipeline members', 'wardley-beta\ncomponent P [0.5, 0.2]\npipeline P {\n  component M1 [0.4]\n  component M2 [0.6]\n  component M3 [0.8]\n}\nevolve P 0.95'],
  ] as const) for (const style of [undefined, 'accessible-high-contrast']) {
    const name = style ? `${example} (${style})` : example, options: RenderOptions = style ? { style: [style] } : {}
    const face = resolveStyleStackWithFace(options.style).face
    const body = parseWardleyBody(text), chart = layoutWardley(body, options, face)
    const byId = new Map(chart.nodes.map(node => [node.id, node]))
    const p = chart.plot
    const lines = [
      ...chart.edges.map(edge => ({ id: edge.id, points: edge.points, owners: [edge.from, edge.to, edge.id] })),
      ...chart.nodes.flatMap(node => node.leader ? [{ id: `${node.id}:leader`, points: node.leader, owners: [node.id] }] : []),
      ...chart.pipelines.map(({ id, x, y, width, height }) => ({ id, points: [{ x, y }, { x: x + width, y }, { x: x + width, y: y + height }, { x, y: y + height }, { x, y }], owners: [] as string[] })),
      { id: 'axes', points: [{ x: p.x, y: p.y }, { x: p.x, y: p.y + p.height }, { x: p.x + p.width, y: p.y + p.height }], owners: [] as string[] },
      ...chart.boundaries.flatMap(boundary => boundary.runs.map(([y0, y1], k) => ({ id: `${boundary.id}#${k}`, points: [{ x: boundary.x, y: y0 }, { x: boundary.x, y: y1 }], owners: [] as string[] }))),
    ]
    const texts = [
      ...chart.labels.map(label => ({ label, owner: undefined as string | undefined })),
      ...chart.nodes.map(node => ({ label: node.label!, owner: node.id })),
      ...chart.edges.flatMap(edge => edge.label ? [{ label: edge.label, owner: edge.id }] : []),
    ].map(({ label, owner }) => ({ text: label.text, owner, x0: label.x - label.block.width / 2, y0: label.y - label.block.height / 2, x1: label.x + label.block.width / 2, y1: label.y + label.block.height / 2 }))
    // One boundary between each pair of stages, across the plot; every break
    // in it is behind a label's clearance box.
    expect(chart.boundaries.length, name).toBe((body.axes.stages ?? [0, 1, 2, 3]).length - 1)
    for (const boundary of chart.boundaries) {
      const ends = [p.y, ...boundary.runs.flat(), p.y + p.height]
      for (let k = 0; k < ends.length; k += 2) if (ends[k + 1]! - ends[k]! > 1e-6) {
        const mid = (ends[k]! + ends[k + 1]!) / 2
        expect(texts.some(t => t.x0 - 4 < boundary.x && boundary.x < t.x1 + 4 && t.y0 - 4 <= mid && mid <= t.y1 + 4), `${name}: ${boundary.id} breaks at ${mid} without text`).toBe(true)
      }
    }
    for (const [i, t] of texts.entries()) {
      for (const other of texts.slice(i + 1)) expect(t.x0 < other.x1 && other.x0 < t.x1 && t.y0 < other.y1 && other.y0 < t.y1, `${name}: "${t.text}" overlaps "${other.text}"`).toBe(false)
      for (const node of chart.nodes) if (node.id !== t.owner) expect(t.x0 < node.x + 7 && node.x - 7 < t.x1 && t.y0 < node.y + 7 && node.y - 7 < t.y1, `${name}: "${t.text}" covers ${node.id}`).toBe(false)
      for (const line of lines) {
        // A caption's own leader reaches it, and a dependency label sits on
        // its own route; a component's own dependencies attach at its mark
        // and do not strike through its caption (#6, #7, #18), unless the
        // author placed the caption over the mark itself.
        if (t.owner && (line.id === `${t.owner}:leader` || line.id === t.owner)) continue
        const mark = t.owner ? byId.get(t.owner) : undefined
        if (mark && line.owners.includes(mark.id) && mark.x > t.x0 && mark.x < t.x1 && mark.y > t.y0 && mark.y < t.y1) continue
        for (let k = 1; k < line.points.length; k++) {
          const a = line.points[k - 1]!, b = line.points[k]!, steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) * 2)
          const inside = Array.from({ length: steps + 1 }, (_, step) => ({ x: a.x + (b.x - a.x) * step / steps, y: a.y + (b.y - a.y) * step / steps }))
            .some(point => point.x > t.x0 && point.x < t.x1 && point.y > t.y0 && point.y < t.y1)
          expect(inside, `${name}: ${line.id} crosses "${t.text}"`).toBe(false)
        }
      }
    }
    for (const node of chart.nodes) {
      expect(node.x).toBeCloseTo(chart.plot.x + node.node.x! / 100 * chart.plot.width)
      expect(node.y).toBeCloseTo(chart.plot.y + (1 - node.node.y! / 100) * chart.plot.height)
      if (node.node.labelOffsetX !== undefined) expect([node.label!.x - node.x, node.label!.y - node.y]).toEqual([node.node.labelOffsetX, node.node.labelOffsetY ?? -14])
    }
    // A sourcing tag stays against its mark (#18 left "[build]" under an
    // evolution arrow well below "Web App").
    for (const tag of chart.labels.filter(label => label.id.startsWith('strategy:'))) {
      const node = byId.get(tag.id.slice('strategy:'.length))!
      expect(Math.hypot(tag.x - node.x, tag.y - node.y), `${name}: ${tag.id} distance`).toBeLessThan(tag.block.width / 2 + 40)
    }
    // Line ink clears every other component's painted mark (the outer ring of
    // an inertia mark, the corner of a pipeline square), and a leader, part of
    // its component's artwork, meets no other component's line.
    const { nodeLineWidth, lineWidth, groupLineWidth } = resolveRenderStyle(options, undefined, face)
    // A line turning inside a pipeline frame keeps the 4px route clearance
    // from the frame's border rather than running along it.
    for (const edge of chart.edges) for (const turn of edge.points.slice(1, -1)) for (const frame of chart.pipelines) {
      if (turn.x < frame.x || turn.x > frame.x + frame.width || turn.y < frame.y || turn.y > frame.y + frame.height) continue
      expect(Math.min(turn.y - frame.y, frame.y + frame.height - turn.y) - (lineWidth + groupLineWidth) / 2, `${name}: ${edge.id} turns against ${frame.id}`).toBeGreaterThanOrEqual(4 - 1e-9)
    }
    const toSegment = (p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) => {
      const dx = b.x - a.x, dy = b.y - a.y, t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)))
      return Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y)
    }
    const side = (p: { x: number; y: number }, q: { x: number; y: number }, r: { x: number; y: number }) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x))
    for (const edge of chart.edges) for (let k = 1; k < edge.points.length; k++) {
      const a = edge.points[k - 1]!, b = edge.points[k]!
      for (const node of chart.nodes) {
        if (node.id === edge.from || node.id === edge.to) continue
        const reach = (node.node.inertia ? 9 : node.node.isPipelineParent ? 6 * Math.SQRT2 : node.node.className === 'anchor' ? 7 : 5) + nodeLineWidth / 2 + lineWidth / 2
        expect(toSegment(node, a, b), `${name}: ${edge.id} passes through ${node.id}`).toBeGreaterThan(reach)
        if (node.leader) {
          const [c, d] = node.leader as [{ x: number; y: number }, { x: number; y: number }]
          expect(side(a, b, c) * side(a, b, d) <= 0 && side(c, d, a) * side(c, d, b) <= 0, `${name}: ${node.id}'s leader meets ${edge.id}`).toBe(false)
        }
      }
    }
    // A turned dependency still leaves and reaches its own component marks.
    for (const edge of chart.edges.filter(edge => !edge.trend)) {
      const from = byId.get(edge.from)!, to = byId.get(edge.to)!, first = edge.points[0]!, last = edge.points.at(-1)!
      expect(Math.hypot(first.x - from.x, first.y - from.y), `${name}: ${edge.id} start`).toBeLessThan(12)
      expect(Math.hypot(last.x - to.x, last.y - to.y), `${name}: ${edge.id} end`).toBeLessThan(12)
    }
  }
})

test('Wardley dashed dependencies and evolution retain visible dash paint', () => {
  const svg = renderMermaidSVG('wardley-beta\ncomponent A [0.6,0.2]\ncomponent B [0.2,0.8]\nA -.-> B\nevolve A 0.9')
  const dependency = svg.match(/<polyline\b[^>]*data-id="dependency:0"[^>]*>/)?.[0], evolution = svg.match(/<polyline\b[^>]*data-id="evolve:0"[^>]*>/)?.[0]
  expect(dependency!).toContain('stroke-dasharray=')
  expect(evolution!).toContain('stroke-dasharray=')
})

test('Wardley paints arrow ink in the declared dependency direction', () => {
  for (const [flow, start, end] of [['+>', false, true], ['+<', true, false], ['+<>', true, true]] as const) {
    for (const [a, b] of [[0.2, 0.8], [0.8, 0.2]]) {
      const svg = renderMermaidSVG(`wardley-beta\ncomponent A [0.8,${a}]\ncomponent B [0.8,${b}]\nA ${flow} -> B`)
      const tags = scanSvgStartTags(svg).map(tag => ({ name: tag.name, attrs: Object.fromEntries(tag.attributes.map(attribute => [attribute.name, attribute.value])) }))
      const edge = tags.find(tag => tag.attrs['data-id'] === 'dependency:0')!
      const route = edge.attrs.points!.replaceAll(',', ' ').trim().split(/\s+/).map(Number)
      expect(Math.sign(route.at(-2)! - route[0]!)).toBe(Math.sign(b! - a!))
      for (const [position, present] of [['start', start], ['end', end]] as const) {
        const reference = edge.attrs[`marker-${position}`]
        expect(Boolean(reference), `${flow}/${a}/${position}: painted arrow`).toBe(present)
        if (!present) continue
        const id = reference!.match(/^url\(#(.+)\)$/)![1]!
        const index = tags.findIndex(tag => tag.name === 'marker' && tag.attrs.id === id)
        const marker = tags[index]!.attrs, polygon = tags[index + 1]!
        expect(polygon.name).toBe('polygon')
        const values = polygon.attrs.points!.replaceAll(',', ' ').trim().split(/\s+/).map(Number)
        // SVG auto orientation follows the forward path tangent at either
        // endpoint. The triangle's tip is its second vertex; its back must
        // extend into the shaft, independently of relationship metadata.
        const rotation = position === 'start' && marker.orient === 'auto-start-reverse' ? -1 : 1
        expect(['auto', 'auto-start-reverse']).toContain(marker.orient!)
        expect((values[2]! - values[0]!) * rotation * (position === 'start' ? -1 : 1), `${flow}/${a}/${position}: actual tip direction`).toBeGreaterThan(0)
        expect([Number(marker.refX), Number(marker.refY)]).toEqual([values[2]!, values[3]!])
      }
    }
  }
})

test('Wardley arrowheads remain visible at each declared node surface', () => {
  for (const [declaration, radius, pipeline] of [['anchor', 7, false], ['component', 5, false], ['component', 9, false], ['component', 6, true], ['component', 9, true]] as const) {
    for (const style of ['accessible-high-contrast', 'crisp', { colors: { bg: '#ffffff', fg: '#000000' }, roles: { node: { lineWidth: 4 } } }] as const) {
      const prefix = `wardley-beta\n${declaration} A [0.5,0.25]${radius === 9 ? ' inertia' : ''}\n${declaration} B [0.5,0.75]${radius === 9 ? ' inertia' : ''}\n${pipeline ? 'pipeline A {\ncomponent A1 [0.1]\n}\npipeline B {\ncomponent B1 [0.9]\n}\n' : ''}`
      const options = { style, embedFontImport: false }
      const plain = decodePng(renderMermaidPNG(`${prefix}A -> B`, { ...options, scale: 1 }))
      const plainSvg = renderMermaidSVG(`${prefix}A -> B`, options)
      const tags = scanSvgStartTags(plainSvg).map(tag => ({ name: tag.name, attrs: Object.fromEntries(tag.attributes.map(attribute => [attribute.name, attribute.value])) }))
      const marks = ['25', '75'].map(value => tags.find(tag => tag.attrs['data-evolution'] === value)!)
      const centers = marks.map(mark => mark.name === 'rect' ? { x: Number(mark.attrs.x) + Number(mark.attrs.width) / 2, y: Number(mark.attrs.y) + Number(mark.attrs.height) / 2 } : { x: Number(mark.attrs.cx), y: Number(mark.attrs.cy) })
      const strokeHalf = Number(marks[0]!.attrs['stroke-width']) / 2
      const route = tags.find(tag => tag.attrs['data-id'] === 'dependency:0')!.attrs.points!.replaceAll(',', ' ').trim().split(/\s+/).map(Number)
      for (const [flow, heads] of [['+>', [false, true]], ['+<', [true, false]], ['+<>', [true, true]]] as const) {
        const directed = decodePng(renderMermaidPNG(`${prefix}A ${flow} -> B`, { ...options, scale: 1 }))
        expect([directed.width, directed.height]).toEqual([plain.width, plain.height])
        for (const [index, center] of centers.entries()) {
          let changed = 0
          for (let y = Math.floor(center.y - 12); y <= Math.ceil(center.y + 12); y++) for (let x = Math.floor(center.x - 20); x <= Math.ceil(center.x + 20); x++) {
            const offset = (y * plain.width + x) * 4
            if ([0, 1, 2, 3].some(channel => plain.rgba[offset + channel] !== directed.rgba[offset + channel])) changed++
          }
          if (heads[index]) expect(changed, `${declaration}/${radius}/${String(style)}/${flow}/${index}: visible arrow ink`).toBeGreaterThan(4)
          else expect(changed, `${declaration}/${radius}/${String(style)}/${flow}/${index}: no arrow ink`).toBe(0)
        }
      }
      expect(route[0]! - centers[0]!.x).toBeCloseTo(radius + strokeHalf, 2)
      expect(centers[1]!.x - route[2]!).toBeCloseTo(radius + strokeHalf, 2)
    }
  }
})

test('Wardley diagonal, vertical and overlapping contacts retain authored direction and targets', () => {
  for (const decoration of ['anchor', 'component', 'inertia', 'pipeline'] as const) for (const [ax, ay, bx, by] of [[0.2, 0.2, 0.8, 0.8], [0.8, 0.8, 0.2, 0.2], [0.5, 0.2, 0.5, 0.8], [0.5, 0.8, 0.5, 0.2]] as const) {
    const body = parseWardleyBody(`wardley-beta\n${decoration === 'anchor' ? 'anchor' : 'component'} A [${ay},${ax}]${decoration === 'inertia' ? ' inertia' : ''}\ncomponent B [${by},${bx}]\n${decoration === 'pipeline' ? 'pipeline A {\ncomponent Child [0.1]\n}\n' : ''}A +<> -> B\nevolve A 0.95`)
    const chart = layoutWardley(body, {}, { node: { lineWidth: 4 } }), a = chart.nodes[0]!, b = chart.nodes[1]!
    for (const node of [a, b]) {
      expect(node.x).toBeCloseTo(chart.plot.x + node.node.x! / 100 * chart.plot.width)
      expect(node.y).toBeCloseTo(chart.plot.y + (1 - node.node.y! / 100) * chart.plot.height)
    }
    const first = chart.edges[0]!.points[0]!, last = chart.edges[0]!.points[1]!, dx = b.x - a.x, dy = b.y - a.y
    // Independent ray/circle and ray/square distances include the outer half
    // stroke. Both contacts must remain on the authored center-to-center ray.
    const distance = decoration === 'pipeline' ? 8 * Math.hypot(dx, dy) / Math.max(Math.abs(dx), Math.abs(dy)) : decoration === 'inertia' ? 11 : decoration === 'anchor' ? 9 : 7
    expect(Math.hypot(first.x - a.x, first.y - a.y)).toBeCloseTo(distance)
    expect(Math.hypot(last.x - b.x, last.y - b.y)).toBeCloseTo(7)
    expect((first.x - a.x) * dy - (first.y - a.y) * dx).toBeCloseTo(0)
    expect((last.x - b.x) * dy - (last.y - b.y) * dx).toBeCloseTo(0)
    const target = chart.edges[1]!.points[1]!
    expect(target.x).toBeCloseTo(chart.plot.x + chart.plot.width * 0.95)
    expect(target.y).toBeCloseTo(a.y)
  }
  for (const declaration of ['anchor', 'component'] as const) for (const [ax, ay, bx, by] of [[0.25, 0.5, 0.26, 0.5], [0.26, 0.5, 0.25, 0.5], [0.25, 0.5, 0.26, 0.51], [0.26, 0.51, 0.25, 0.5], [0.25, 0.5, 0.25, 0.51]] as const) {
    const chart = layoutWardley(parseWardleyBody(`wardley-beta\n${declaration} A [${ay},${ax}]\n${declaration} B [${by},${bx}]\nA +<> -> B\nevolve A ${bx}`)), a = chart.nodes[0]!, b = chart.nodes[1]!
    const [start, end] = chart.edges[0]!.points
    expect((end!.x - start!.x) * (b.x - a.x) + (end!.y - start!.y) * (b.y - a.y), `${declaration}/${ax}/${ay}/${bx}/${by}: authored dependency direction`).toBeGreaterThan(0)
    const trend = chart.edges[1]!.points, target = trend[1]!
    expect(target.x).toBeCloseTo(chart.plot.x + chart.plot.width * bx)
    expect(target.y).toBeCloseTo(a.y)
    if (bx !== ax) expect((target.x - trend[0]!.x) * (bx - ax), `${declaration}: authored evolution direction`).toBeGreaterThan(0)
    for (const node of [a, b]) {
      expect(node.x).toBeCloseTo(chart.plot.x + node.node.x! / 100 * chart.plot.width)
      expect(node.y).toBeCloseTo(chart.plot.y + (1 - node.node.y! / 100) * chart.plot.height)
    }
  }
  const coincident = layoutWardley(parseWardleyBody('wardley-beta\ncomponent A [0.5,0.5]\ncomponent B [0.5,0.5]\nA +<> -> B\nevolve A 0.5'))
  expect(coincident.edges.flatMap(edge => edge.points).every(point => Number.isFinite(point.x) && Number.isFinite(point.y))).toBe(true)
})

test('Wardley keeps clustered overflow captions clear of occupied legends and notes', () => {
  const clustered = (count: number, extras: string) => ['wardley-beta', ...Array.from({ length: count }, (_, i) => `component "Component number ${i} with full caption" [0.5,0.5]`), extras].join('\n')
  const cases: Array<{ source: string; options: RenderOptions }> = [
    { source: clustered(23, 'annotation 1, [0.2,0.2] "Legend text occupying fallback captions"'), options: {} },
    { source: clustered(30, 'annotation 1, [0.2,0.2] "First occupied legend"\nannotation 2, [0.1,0.1] "Second occupied legend"\nnote "An authored note" [0.45,0.25]').replace('" [0.5,0.5]', '" [0.5,0.5] label [-40,-20]'), options: { style: { roles: { node: { fontSize: 26, fontWeight: 700 } } } } },
  ]
  for (const { source, options } of cases) {
    const body = parseWardleyBody(source), original = JSON.stringify(body), chart = layoutWardley(body, options, resolveStyleStackWithFace(options.style).face)
    for (const node of chart.nodes) {
      expect(node.x).toBeCloseTo(chart.plot.x + node.node.x! / 100 * chart.plot.width)
      expect(node.y).toBeCloseTo(chart.plot.y + (1 - node.node.y! / 100) * chart.plot.height)
      if (node.node.labelOffsetX !== undefined) {
        expect(node.label!.x - node.x).toBe(node.node.labelOffsetX)
        expect(node.label!.y - node.y).toBe(node.node.labelOffsetY ?? -14)
        continue
      }
      for (const other of [...chart.labels, ...chart.nodes.filter(other => other !== node).map(other => other.label!)]) {
        const caption = node.label!
        expect(Math.abs(caption.x - other.x) < (caption.block.width + other.block.width) / 2 && Math.abs(caption.y - other.y) < (caption.block.height + other.block.height) / 2, `${node.id}/${other.id}: automatic text overlap`).toBe(false)
      }
    }
    expect(JSON.stringify(body)).toBe(original)
    expect(verifyMermaid(source, { renderOptions: options }).ok).toBe(true)
    expect(renderMermaidSVG(source, options)).toContain('Component number 22 with full caption')
  }
})
