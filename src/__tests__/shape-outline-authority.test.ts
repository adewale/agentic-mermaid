import { describe, expect, test } from 'bun:test'
import { FLOWCHART_V11_SHAPES } from '../flowchart-shapes.ts'
import { renderMermaidSVG } from '../index.ts'
import { parseMermaid } from '../parser.ts'
import { auditRouteContracts, shapePorts } from '../route-contracts.ts'
import { renderedEndpointContact } from '../rendered-endpoint-diagnostics.ts'
import { clipEdgeToShape, isOutwardShapeApproach, trimOccludedShapeEndpoint } from '../shape-clipping.ts'
import { paintsNodeFill, pointOnRoutingBoundary, pointOnShapeSide, shapeOutline, shapeRoutingProfile } from '../shape-outline.ts'
import type { NodeShape, PositionedNode } from '../types.ts'
import { runRouteGraphStages } from '../basalt/graph/route/pipeline.ts'
import { applyDirectRouteContracts } from '../basalt/graph/route/contracts.ts'
import { graphLayout, withPlacedRoutes } from './helpers/placed-routes.ts'

const PAINT = { fill: '#fff', stroke: '#000', strokeWidth: '1' }
const node = (shape: PositionedNode['shape'], semanticShape?: string): PositionedNode => ({
  id: semanticShape ?? shape,
  label: 'X',
  shape,
  ...(semanticShape ? { semanticShape } : {}),
  x: 10,
  y: 20,
  width: 100,
  height: 40,
})

const ENVELOPE_SHAPES = new Set([
  'cloud', 'brace', 'brace-r', 'braces', 'datastore', 'delay', 'h-cyl',
  'lin-cyl', 'curv-trap', 'doc', 'lin-doc', 'docs', 'st-rect', 'flag',
  'bow-rect', 'tag-doc',
])

// Every geometric shape; the Record makes a new NodeShape a type error here.
const GEOMETRIC_SHAPES = Object.keys({
  rectangle: 1, service: 1, rounded: 1, diamond: 1, stadium: 1, circle: 1, ellipse: 1, subroutine: 1, doublecircle: 1,
  hexagon: 1, cylinder: 1, asymmetric: 1, trapezoid: 1, 'trapezoid-alt': 1, 'lean-r': 1, 'lean-l': 1,
  'state-start': 1, 'state-end': 1, 'state-fork': 1, 'state-join': 1, 'state-choice': 1, 'state-history': 1, 'state-note': 1,
} satisfies Record<NodeShape, 1>) as NodeShape[]

describe('canonical shape outline authority', () => {
  test('partial rectangle borders paint exactly the requested sides and expose an honest routing envelope', () => {
    const positioned = { ...node('rectangle'), borders: 'lt' }
    const outline = shapeOutline(positioned, PAINT)
    expect(outline.geometry).toEqual({ kind: 'compound', children: [
      { kind: 'rect', x: 10, y: 20, width: 100, height: 40 },
      { kind: 'line', x1: 10, y1: 20, x2: 10, y2: 60 },
      { kind: 'line', x1: 10, y1: 20, x2: 110, y2: 20 },
    ] })
    expect(outline.childPaints?.[0]).toEqual({ fill: '#fff', stroke: 'none' })
    expect(outline.childPaints?.slice(1)).toEqual([{ stroke: '#000', strokeWidth: '1' }, { stroke: '#000', strokeWidth: '1' }])
    expect(shapeRoutingProfile(positioned).boundary.kind).toBe('envelope')
    positioned.borders = 'lrtb'
    expect(shapeRoutingProfile(positioned).boundary.kind).toBe('rect')
  })
  test('compound outlines dash each stroked piece and leave the fill-only body intact', () => {
    const positioned = node('cylinder')
    const paints = shapeOutline(positioned, { ...PAINT, strokeDasharray: '5 2' }).childPaints!
    const bodies = paints.filter(piece => piece.stroke === 'none')
    expect(bodies).toEqual([{ fill: '#fff', stroke: 'none' }])
    for (const piece of paints) if (piece.stroke !== 'none') expect(piece.strokeDasharray).toBe('5 2')
  })

  // A filled cylinder is opaque: its base shows the near arc only. A full
  // ellipse painted over the body draws the far rim through the label.
  test.each([
    ['flowchart', 'flowchart LR\n  A[(Store)]', /<g class="node" data-id="A"[^]*?<\/g>/],
    ['C4', 'C4Container\nContainerDb(db,"Store","SQL","Keeps rows")', /<g class="node c4-container" data-id="db"[^]*?<\/g>/],
    ['sequence', 'sequenceDiagram\n  participant D@{ "type": "database" }\n  D->>D: Tick', /<g class="sequence-actor-glyph[^]*?<\/g>/],
  ] as const)('a filled %s database shows its whole top rim and only the near arc of its base', (_family, source, group) => {
    const number = (tag: string, name: string) => Number(tag.match(new RegExp(`\\b${name}="([^"]+)"`))?.[1])
    const pieces = [...renderMermaidSVG(source).match(group)![0].matchAll(/<(rect|line|ellipse|path)\b[^>]*>/g)].map(([tag, kind]) => ({ tag, kind }))
    const rim = pieces.at(-1)!
    expect(rim.kind).toBe('ellipse')
    const caps = pieces.flatMap((piece, index) => piece.kind === 'ellipse' && index < pieces.length - 1 ? [{ index, cx: number(piece.tag, 'cx'), cy: number(piece.tag, 'cy'), rx: number(piece.tag, 'rx'), ry: number(piece.tag, 'ry') }] : [])
    // The writer spells a long decimal at twelve significant digits
    // (formatSvgNumber), each attribute on its own: a measured width of
    // 211.48955078125 stays whole while the cap's centre 129.744775390625 is
    // written 129.744775391, so the cap's edge read back can sit up to about
    // 1e-9px past the body's. Compare at a tolerance well under that spelling.
    const spelling = 1e-8
    for (const cap of caps) {
      expect(cap.cy).toBeGreaterThan(number(rim.tag, 'cy'))
      // A later fill covers the cap's far half, from its top down to its centre line.
      expect(pieces.slice(cap.index + 1).some(({ tag, kind }) => kind === 'rect' && !/\bfill="none"/.test(tag)
        && number(tag, 'x') <= cap.cx - cap.rx + spelling && number(tag, 'x') + number(tag, 'width') >= cap.cx + cap.rx - spelling
        && number(tag, 'y') <= cap.cy - cap.ry + spelling && number(tag, 'y') + number(tag, 'height') >= cap.cy - spelling)).toBe(true)
    }
  })

  test('authored rectangle radii govern paint, curved contact, straight attachment spans and cache invalidation', () => {
    const positioned = { ...node('rectangle'), inlineStyle: { rx: '30px !IMPORTANT', ry: '10!important' } }
    const profile = shapeRoutingProfile(positioned)
    expect(shapeOutline(positioned, PAINT).geometry).toMatchObject({ rx: 30, ry: 10 })
    expect(profile.sides.N).toMatchObject({ kind: 'dynamic', lo: 40, hi: 80 })
    const edge = clipEdgeToShape([{ x: 10, y: 25 }, { x: -30, y: 25 }], positioned, true)
    const corner = edge[0]!
    expect(corner.x).toBeCloseTo(40 - 30 * Math.sqrt(0.75), 8)
    expect(isOutwardShapeApproach(positioned, corner, edge[1]!)).toBe(true)
    expect(isOutwardShapeApproach(positioned, { x: 10, y: 25 }, edge[1]!)).toBe(false)
    expect(pointOnRoutingBoundary(profile.boundary, 'W', 25)).toEqual(corner)

    positioned.inlineStyle.rx = '100'
    expect(shapeOutline(positioned, PAINT).geometry).toMatchObject({ rx: 50, ry: 10 })
    expect(shapeRoutingProfile(positioned).sides.N.kind).toBe('port')
    positioned.inlineStyle.ry = '0'
    expect(shapeRoutingProfile(positioned).boundary.kind).toBe('rect')
    const onlyY = { ...node('rounded'), inlineStyle: { ry: '8' } }
    expect(shapeOutline(onlyY, PAINT).geometry).toMatchObject({ rx: 8, ry: 8 })
  })

  test.each(['report', 'strict'] as const)('the %s renderer seats a fan-out on the written corners in either style order', layoutSafety => {
    // Use different paddings so the two orders exercise fresh placements.
    for (const padding of [20, 21]) {
      for (const rounded of padding === 20 ? [true, false] : [false, true]) {
        const style = rounded ? 'ry:18' : 'rx:undefined,ry:18'
        const svg = renderMermaidSVG(`flowchart LR\n A --> B & C & D\n style A ${style}`, { padding, layoutSafety, embedFontImport: false })
        const rect = svg.match(/<rect\b[^>]*data-id="node-shape:A"[^>]*>/)![0]
        const attr = (key: string) => Number(rect.match(new RegExp(`\\b${key}="([^"]+)"`))?.[1] ?? 0)
        const radius = rounded ? 18 : 0
        expect([attr('rx'), attr('ry')]).toEqual([radius, radius])
        const route = svg.match(/<polyline\b[^>]*data-from="A"[^>]*data-to="B"[^>]*>/)![0]
        const [x, y] = route.match(/points="([^ ]+)/)![1]!.split(',').map(Number)
        const right = attr('x') + attr('width')
        if (rounded) {
          expect(y!).toBeLessThan(attr('y') + radius)
          expect(Math.hypot(x! - (right - radius), y! - (attr('y') + radius))).toBeCloseTo(radius, 7)
        } else expect(x).toBe(right)
      }
    }
  })

  test.each(['icon', 'image'] as const)('a rectangular %s keeps the authored arc around its media', semantic => {
    const owner = { ...node('rectangle', semantic), inlineStyle: { ry: '20' } }
    expect(renderedEndpointContact(owner, { x: 106, y: 28 }).onBoundary).toBe(true)
    expect(renderedEndpointContact(owner, { x: 110, y: 28 }).onBoundary).toBe(false)
  })

  test('the independent rectangle audit measures straight sides and quarter ellipses in pixels', () => {
    const positioned = { ...node('rectangle', 'rect'), inlineStyle: { rx: '30px !important', ry: '10' } }
    const on = (x: number, y: number) => renderedEndpointContact(positioned, { x, y }, 1).onBoundary
    // Upper-left ellipse centred at (40, 30). Its (4/5, 3/5) point
    // has outward normal proportional to (-4, -9).
    const offset = (distance: number) => on(16 - distance * 4 / Math.sqrt(97), 24 - distance * 9 / Math.sqrt(97))
    for (const sign of [-1, 1]) {
      expect(offset(sign * .99)).toBe(true)
      expect(offset(sign * 1.01)).toBe(false)
    }
    expect(on(10, 24)).toBe(false)
    expect(on(60, 20)).toBe(true)
    expect(on(110, 40)).toBe(true)
    expect(on(109, 30)).toBe(false) // Exactly one pixel from the end of the flat.
    expect(on(104, 56)).toBe(true)
    positioned.inlineStyle = { rx: '5', ry: '1000' }
    expect(on(108, 56)).toBe(true) // Clamped lower-right arc centred at (105, 40).
    positioned.inlineStyle.ry = '0'
    expect(on(110, 60)).toBe(true)
    positioned.inlineStyle.ry = '10'
    positioned.semanticShape = 'tag-rect'
    expect(on(110, 60)).toBe(true) // A semantic decoration draws a square corner.
  })

  test('ellipse paint and every routed endpoint share the same curved boundary', () => {
    const ellipse = node('ellipse')
    const expected = { kind: 'ellipse' as const, cx: 60, cy: 40, rx: 50, ry: 20 }
    const outline = shapeOutline(ellipse, PAINT)
    expect(outline.geometry).toEqual(expected)
    expect(outline.routing).toEqual(expected)
    for (const target of [{ x: 160, y: 40 }, { x: 160, y: 140 }, { x: 60, y: -60 }]) {
      const point = clipEdgeToShape([{ x: 60, y: 40 }, target], ellipse, true)[0]!
      expect(((point.x - 60) / 50) ** 2 + ((point.y - 40) / 20) ** 2).toBeCloseTo(1, 8)
    }
    // The independent endpoint audit judges contact on the same ellipse, not its box.
    for (const angle of [Math.PI / 4, Math.PI * 0.8, -Math.PI / 3]) {
      const point = { x: 60 + 50 * Math.cos(angle), y: 40 + 20 * Math.sin(angle) }
      expect(renderedEndpointContact(ellipse, point, .5)).toEqual({ policy: 'exact', onBoundary: true })
    }
    expect(renderedEndpointContact(ellipse, { x: 110, y: 22 }, .5).onBoundary).toBe(false)
    const positioned = graphLayout('flowchart LR\nA(-a wide ellipse label-) --> B[Done]', { graphLayout: {} }).layout.positioned
    const source = positioned.nodes.find(candidate => candidate.id === 'A')!
    expect(positioned.edges[0]!.points[0]).toEqual(shapePorts(source).E)
    const text = source.labelBlock!
    expect((text.width / source.width) ** 2 + (text.height / source.height) ** 2).toBeLessThan(1)
  })
  // Node text is inked against the node's fill only where the outline paints
  // it (an open symbol leaves its label on the page), so the two must agree.
  test('paintsNodeFill says exactly which outlines paint the node fill', () => {
    const fill = '#123456'
    const nodes = [
      ...Object.entries(FLOWCHART_V11_SHAPES).map(([semanticShape, definition]) => node(definition.geometry, semanticShape)),
      ...GEOMETRIC_SHAPES.map(shape => node(shape)),
    ]
    for (const positioned of nodes) {
      const outline = shapeOutline(positioned, { ...PAINT, fill })
      const painted = [outline.paint, ...outline.childPaints ?? []].some(paint => paint.fill === fill)
      expect(paintsNodeFill(positioned), positioned.semanticShape ?? positioned.shape).toBe(painted)
    }
  })

  test('every documented semantic shape declares a bounded routing policy', () => {
    for (const [semanticShape, definition] of Object.entries(FLOWCHART_V11_SHAPES)) {
      const outline = shapeOutline(node(definition.geometry, semanticShape), PAINT)
      expect(outline.geometry, semanticShape).toBeDefined()
      if (semanticShape === 'text') expect(outline.routing.kind, semanticShape).toBe('none')
      else if (ENVELOPE_SHAPES.has(semanticShape)) expect(outline.routing.kind, semanticShape).toBe('envelope')
      else expect(outline.routing.kind, semanticShape).not.toBe('envelope')
    }
  })

  test('routing profiles reuse unchanged geometry without leaking route-owned points', () => {
    const positioned = node('circle', 'sm-circ')
    const first = shapeRoutingProfile(positioned)
    expect(shapeRoutingProfile(positioned)).toBe(first)

    const routedPort = shapePorts(positioned).E
    routedPort.x += 100
    expect(shapePorts(positioned).E).toEqual(first.sides.E.preferred)
  })

  test('routing profiles distinguish missing radii from authored values through in-place edits', () => {
    const style: Record<string, string> = { ry: '17' }
    const positioned = { ...node('rectangle'), inlineStyle: style }
    const boundary = () => shapeRoutingProfile(positioned).boundary
    const square = { kind: 'rect' as const, x: 10, y: 20, width: 100, height: 40 }
    expect(boundary()).toEqual({ ...square, rx: 17, ry: 17 })
    style.rx = 'undefined'
    expect(boundary()).toEqual(square)
    style.rx = '13'
    style.ry = 'undefined'
    expect(boundary()).toEqual(square)
    delete style.ry
    expect(boundary()).toEqual({ ...square, rx: 13, ry: 13 })
    // A malformed borrowed value must still reach the length parser.
    Object.assign(style, { rx: 13 })
    expect(boundary).toThrow(TypeError)
  })

  test('border and radius strings cannot shift the boundary between outline fields', () => {
    const positioned = { ...node('rectangle'), borders: 'l|rtb', inlineStyle: { rx: '1' } }
    expect(shapeRoutingProfile(positioned).boundary.kind).toBe('rect')
    positioned.borders = 'l'
    positioned.inlineStyle.rx = 'rtb|1'
    expect(shapeRoutingProfile(positioned).boundary.kind).toBe('envelope')
  })

  test('a borrowed rectangle keeps its exact coordinates across revisions', () => {
    const positioned = node('rectangle')
    for (const x of [0, -0, Infinity, -Infinity, NaN]) {
      positioned.x = x
      const boundary = shapeRoutingProfile(positioned).boundary
      expect(boundary.kind === 'rect' && Object.is(boundary.x, x)).toBe(true)
    }
  })

  test('routing-profile reuse invalidates after every geometry input', () => {
    const mutations: Array<(positioned: PositionedNode) => void> = [
      positioned => { positioned.x += 13 },
      positioned => { positioned.y += 7 },
      positioned => { positioned.width += 11 },
      positioned => { positioned.height += 5 },
      positioned => { positioned.shape = 'diamond' },
      positioned => { positioned.semanticShape = 'cross-circ' },
    ]
    for (const mutate of mutations) {
      const positioned = node('circle', 'sm-circ')
      const before = shapeRoutingProfile(positioned)
      mutate(positioned)
      expect(shapeRoutingProfile(positioned)).not.toBe(before)
    }
  })

  test('exact polygon/circle paint geometry is the routing geometry', () => {
    for (const semanticShape of ['bang', 'notch-rect', 'hourglass', 'bolt', 'tri', 'notch-pent', 'flip-tri', 'sl-rect']) {
      const outline = shapeOutline(node(FLOWCHART_V11_SHAPES[semanticShape]!.geometry, semanticShape), PAINT)
      expect(outline.geometry.kind, semanticShape).toBe('polygon')
      expect(outline.routing.kind, semanticShape).toBe('polygon')
      if (outline.geometry.kind === 'polygon' && outline.routing.kind === 'polygon') {
        expect(outline.routing.points, semanticShape).toEqual(outline.geometry.points)
      }
    }
    // Symbols keep their own size at the box centre; the box also holds the label.
    const small = shapeOutline(node('circle', 'sm-circ'), PAINT)
    expect(small.geometry).toEqual({ kind: 'circle', cx: 60, cy: 40, r: 7 })
    expect(small.routing).toEqual({ kind: 'ellipse', cx: 60, cy: 40, rx: 7, ry: 7 })
    const crossed = shapeOutline(node('circle', 'cross-circ'), PAINT)
    expect(crossed.routing).toEqual({ kind: 'ellipse', cx: 60, cy: 40, rx: 12, ry: 12 })
  })

  test('state start/end clipping uses the painted outer radius, not the layout box', () => {
    for (const shape of ['state-start', 'state-end'] as const) {
      const state = { ...node(shape), x: 0, y: 0, width: 20, height: 20 }
      const outline = shapeOutline(state, PAINT)
      expect(outline.routing).toEqual({ kind: 'ellipse', cx: 10, cy: 10, rx: 8, ry: 8 })
      expect(clipEdgeToShape([{ x: 20, y: 10 }, { x: 30, y: 10 }], state, true)[0])
        .toEqual({ x: 18, y: 10 })
    }
  })

  test('polygon clipping preserves outward contacts and repairs contacts across the node', () => {
    const hexagon = { ...node('hexagon'), x: 0, y: 0, width: 100, height: 60 }
    for (const [contact, adjacent, expected] of [
      [{ x: 100, y: 30 }, { x: 130, y: 10 }, { x: 100, y: 30 }],
      [{ x: 0, y: 30 }, { x: -30, y: 10 }, { x: 0, y: 30 }],
      [{ x: 0, y: 30 }, { x: 150, y: 30 }, { x: 100, y: 30 }],
      [{ x: 100, y: 30 }, { x: -50, y: 30 }, { x: 0, y: 30 }],
    ]) {
      expect(clipEdgeToShape([contact!, adjacent!], hexagon, true)[0]).toEqual(expected)
      expect(clipEdgeToShape([adjacent!, contact!], hexagon, false)[1]).toEqual(expected)
    }
  })

  test.each(['rectangle', 'circle', 'ellipse', 'stadium', 'cylinder', 'hexagon'] as const)('late %s terminal clipping retains the existing exterior subpath', shape => {
    const y = shape === 'circle' ? 50 : 30
    const owner = { ...node(shape), x: 0, y: 0, width: 100, height: y * 2 }
    // At this centerline every listed painted outline has extrema x=0/100.
    const points = [{ x: 100, y }, { x: -40, y }, { x: -40, y: 100 }]
    const expected = [{ x: 0, y }, { x: -40, y }, { x: -40, y: 100 }]
    expect(trimOccludedShapeEndpoint(points, owner, true)).toEqual(expected)
    expect(trimOccludedShapeEndpoint([...points].reverse(), owner, false)).toEqual([...expected].reverse())
  })

  test('outward contact distinguishes smooth tangency, sharp vertices and rectangular corners without a scale cutoff', () => {
    const circle = { ...node('circle'), x: 0, y: 0, width: 100, height: 100 }
    expect(isOutwardShapeApproach(circle, { x: 50, y: 0 }, { x: 150, y: 0 })).toBe(false)
    const stadium = { ...node('stadium'), x: 0, y: 0, width: 200, height: 100 }
    expect(isOutwardShapeApproach(stadium, { x: 150, y: 0 }, { x: 250, y: 0 })).toBe(false)
    const diamond = { ...node('diamond'), x: 0, y: 0, width: 100, height: 100 }
    expect(isOutwardShapeApproach(diamond, { x: 50, y: 0 }, { x: -50, y: 0 })).toBe(true)
    const rectangle = { ...node('rectangle'), x: 0, y: 0, width: 100, height: 100 }
    expect(isOutwardShapeApproach(rectangle, { x: 50, y: 0 }, { x: 100, y: 0 })).toBe(false)
    expect(isOutwardShapeApproach(rectangle, { x: 100, y: 0 }, { x: 150, y: 0 })).toBe(true)
    const large = { ...circle, width: 2e10, height: 2e10 }
    expect(isOutwardShapeApproach(large, { x: 2e10, y: 1e10 }, { x: 3e10, y: 1e10 })).toBe(true)
  })

  test('terminal clipping preserves exterior stale prefixes, including concave gaps inside the layout box', () => {
    const rectangle = { ...node('rectangle'), x: 0, y: 0, width: 100, height: 60 }
    const outside = [{ x: 120, y: 30 }, { x: 50, y: 30 }, { x: -40, y: 30 }]
    expect(trimOccludedShapeEndpoint(outside, rectangle, true)).toBe(outside)
    const hourglass = { ...node('diamond', 'hourglass'), x: 0, y: 0, width: 100, height: 60 }
    const gap = [{ x: 90, y: 30 }, { x: 50, y: 30 }, { x: 50, y: 100 }]
    expect(trimOccludedShapeEndpoint(gap, hourglass, true)).toBe(gap)
    const envelope = node('rectangle', 'cloud')
    expect(trimOccludedShapeEndpoint(outside, envelope, true)).toBe(outside)
    const circle = { ...node('circle'), x: 0, y: 0, width: 100, height: 100 }
    const excursion = [{ x: 50, y: 0 }, { x: 150, y: 0 }, { x: 150, y: 100 }, { x: 50, y: 100 }, { x: 50, y: 150 }]
    expect(trimOccludedShapeEndpoint(excursion, circle, true)).toBe(excursion)
    const concaveExcursion = [{ x: 81, y: 10 }, { x: 81, y: 50 }, { x: 81, y: 100 }]
    expect(trimOccludedShapeEndpoint(concaveExcursion, hourglass, true)).toBe(concaveExcursion)
  })

  test('polygon clipping repairs a contact whose shaft re-enters a concave outline', () => {
    // An unlabelled hourglass: the 30x30 symbol fills its box.
    const hourglass = { ...node(FLOWCHART_V11_SHAPES.hourglass!.geometry, 'hourglass'), label: '', x: 0, y: 0, width: 30, height: 30 }
    for (const [contact, adjacent, expected] of [
      [{ x: 24, y: 5 }, { x: 24, y: 160 }, { x: 24, y: 30 }],
      [{ x: 24, y: 25 }, { x: 24, y: -100 }, { x: 24, y: 0 }],
      [{ x: 24, y: 5 }, { x: 27, y: 160 }, { x: 24, y: 30 }],
    ]) {
      expect(clipEdgeToShape([contact!, adjacent!], hourglass, true)[0]).toEqual(expected)
      expect(clipEdgeToShape([adjacent!, contact!], hourglass, false)[1]).toEqual(expected)
    }
  })

  test('a missed intersection recovers only an unambiguous box face', () => {
    const diamond = { ...node('diamond'), x: 0, y: 0, width: 100, height: 100 }
    for (const [endpoint, adjacent, expected] of [
      [{ x: 25, y: -1e-12 }, { x: 24, y: -1e-12 }, { x: 25, y: 25 }],
      [{ x: 25, y: 100 + 1e-12 }, { x: 24, y: 100 + 1e-12 }, { x: 25, y: 75 }],
      [{ x: -1e-12, y: 25 }, { x: -1e-12, y: 24 }, { x: 25, y: 25 }],
      [{ x: 100 + 1e-12, y: 25 }, { x: 100 + 1e-12, y: 24 }, { x: 75, y: 25 }],
    ]) {
      expect(clipEdgeToShape([endpoint!, adjacent!], diamond, true)[0]).toEqual(expected)
      expect(clipEdgeToShape([adjacent!, endpoint!], diamond, false)[1]).toEqual(expected)
    }
    const corner = { x: -1e-12, y: -1e-12 }
    expect(clipEdgeToShape([corner, { x: -1, y: corner.y }], diamond, true)[0]).toBe(corner)
    const unknown = { x: 125, y: -1 }
    expect(clipEdgeToShape([unknown, { x: 126, y: -1 }], diamond, true)[0]).toBe(unknown)
  })

  test('an explicit zero corner radius remains square on rounded nodes', () => {
    const rounded = node('rounded')
    expect(shapeOutline(rounded, PAINT).geometry).toEqual({
      kind: 'rect', x: 10, y: 20, width: 100, height: 40, rx: 6, ry: 6,
    })
    expect(shapeOutline(rounded, PAINT, 0).geometry).toEqual({
      kind: 'rect', x: 10, y: 20, width: 100, height: 40, rx: 0, ry: 0,
    })
  })

  test('small-circle clipping cannot fall back to its full-size circle geometry', () => {
    const small = node('circle', 'sm-circ')
    const clipped = clipEdgeToShape([{ x: 110, y: 40 }, { x: 140, y: 40 }], small, true)[0]!
    expect(clipped.x).toBeCloseTo(67, 8)
    expect(clipped.y).toBe(40)
  })

  test('the settled route pipeline cannot restore a small circle bounding-box port', () => {
    const graph = graphLayout('flowchart LR\n  A[Source] --> B@{ shape: sm-circ, label: "" }').layout.positioned
    const target = graph.nodes.find(candidate => candidate.id === 'B')!
    const endpoint = graph.edges[0]!.points.at(-1)!
    expect(endpoint.x).toBeCloseTo(target.x + target.width / 2 - 7, 8)
    expect(endpoint.y).toBeCloseTo(target.y + target.height / 2, 8)
  })

  test('the final route audit independently rejects a small-circle bounding-box endpoint', () => {
    const text = 'flowchart LR\n  A[Source] --> B@{ shape: sm-circ, label: "" }', source = parseMermaid(text)
    const positioned = structuredClone(graphLayout(text).layout.positioned)
    const target = positioned.nodes.find(candidate => candidate.id === 'B')!
    // The unlabelled symbol fills its box, so the box corner is off the circle.
    positioned.edges[0]!.points[positioned.edges[0]!.points.length - 1] = { x: target.x, y: target.y }
    expect(auditRouteContracts(positioned, source)).toContainEqual({
      code: 'ROUTE_SHAPE_MISANCHOR',
      edge: 'A->B#0',
      node: 'B',
    })
  })

  test('the settled route pipeline uses painted State pseudostate radii', () => {
    const graph = graphLayout('stateDiagram-v2\n  direction LR\n  [*] --> Ready\n  Ready --> [*]').layout.positioned
    const nodeMap = new Map(graph.nodes.map(candidate => [candidate.id, candidate]))
    for (const edge of graph.edges) {
      const source = nodeMap.get(edge.source)!
      const target = nodeMap.get(edge.target)!
      if (source.shape === 'state-start') {
        expect(edge.points[0]!.x).toBeCloseTo(source.x + source.width - 2, 8)
      }
      if (target.shape === 'state-end') {
        expect(edge.points.at(-1)!.x).toBeCloseTo(target.x + 2, 8)
      }
    }
  })

  test('route-contract shortening stays on every exact semantic outline in every direction', () => {
    const directions = ['LR', 'RL', 'TD', 'BT'] as const
    const sides = (direction: typeof directions[number]) => direction === 'LR'
      ? ['E', 'W'] as const : direction === 'RL'
        ? ['W', 'E'] as const : direction === 'BT'
          ? ['N', 'S'] as const : ['S', 'N'] as const
    const failures: string[] = []

    for (const direction of directions) for (const semanticShape of Object.keys(FLOWCHART_V11_SHAPES)) {
      const text = `flowchart ${direction}\n  A[Source] --> B@{ shape: ${semanticShape}, label: "X" }`
      const [sourceSide, targetSide] = sides(direction)
      const horizontal = direction === 'LR' || direction === 'RL'
      const main = horizontal ? 'x' : 'y'
      const cross = horizontal ? 'y' : 'x'
      const point = (m: number, c: number) => horizontal ? { x: m, y: c } : { x: c, y: m }
      // Basalt's routed storage, with its one route displaced into a jog that
      // its route-contract stage shortens again.
      withPlacedRoutes(text, ({ state, tracks }) => {
        runRouteGraphStages(state, tracks)
        const edge = state.edges[0]!
        const shape = (owner: number) => state.lanes.nodeShape(state.nodes.findIndex(candidate => candidate.owner === owner))
        const source = shape(edge.from), target = shape(edge.to)
        const start = shapePorts(source)[sourceSide]
        const end = shapePorts(target)[targetSide]
        const m1 = start[main] + (end[main] - start[main]) * .3
        const m2 = start[main] + (end[main] - start[main]) * .7
        const displaced = start[cross] + 5
        state.setRoute(0, [start, point(m1, start[cross]), point(m1, displaced), point(m2, displaced), point(m2, end[cross]), end])

        applyDirectRouteContracts(state)
        const points = state.pathPoints(edge.path)
        for (const [which, endpoint, owner, side] of [
          ['source', points[0]!, source, sourceSide],
          ['target', points.at(-1)!, target, targetSide],
        ] as const) {
          const profile = shapeRoutingProfile(owner)
          if (profile.boundary.kind === 'envelope' || profile.boundary.kind === 'none') continue
          const lane = horizontal ? endpoint.y : endpoint.x
          const expected = pointOnShapeSide(profile, side, lane)
          if (!expected || Math.hypot(endpoint.x - expected.x, endpoint.y - expected.y) > .01) {
            failures.push(`${direction}/${semanticShape}/${which}`)
          }
          const independent = renderedEndpointContact(owner, endpoint, .5)
          if (independent.policy !== 'none' && !independent.onBoundary) {
            failures.push(`${direction}/${semanticShape}/${which}/independent`)
          }
        }
      })
      // The public layout's own route passes the independent audit too.
      if (auditRouteContracts(graphLayout(text).layout.positioned, parseMermaid(text)).some(finding => finding.code === 'ROUTE_SHAPE_MISANCHOR')) {
        failures.push(`${direction}/${semanticShape}/audit`)
      }
    }
    expect(failures).toEqual([])
  }, 30_000)
})

describe('notes', () => {
  // A note reads as a note, not a card: every family's SVG notes take one
  // outline, a sheet with its top right corner folded, as the terminal's one
  // note painter draws them (◥). The families once drew a rounded rectangle
  // each, which in State read as another state.
  test.each([
    ['State', 'stateDiagram-v2\nA --> B\nnote right of A : hello there'],
    ['State floating', 'stateDiagram-v2\nA --> B\nnote "hello there" as N1'],
    ['UseCase', 'usecase-beta\nactor User\nUser --> Login\nnote for Login "hello there"'],
    ['Class', 'classDiagram\nclass A\nnote for A "hello there"'],
    ['Sequence', 'sequenceDiagram\nAlice->>Bob: hi\nnote right of Bob: hello there'],
  ])('a %s note is drawn with a folded corner', (_family, source) => {
    // Shapes write their points as x,y pairs (markers write "x y" pairs).
    const outlines = [...renderMermaidSVG(source).matchAll(/<polygon points="(-?[\d.]+,[^"]+)"/g)]
      .map(([, points]) => points!.trim().split(/\s+/).map(pair => pair.split(',').map(Number) as [number, number]))
    expect(outlines).toHaveLength(1)
    const points = outlines[0]!
    const xs = points.map(([x]) => x), ys = points.map(([, y]) => y)
    const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
    // Three square corners and one cut: the top right is not a point of it.
    expect(points).toHaveLength(5)
    for (const corner of [[left, top], [right, bottom], [left, bottom]]) expect(points).toContainEqual(corner as [number, number])
    expect(points).not.toContainEqual([right, top])
  })
})
