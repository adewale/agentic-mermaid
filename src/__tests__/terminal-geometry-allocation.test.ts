import { describe, expect, test } from 'bun:test'
import { combinedOccupancy, fixedObstacles, OccupancyMap } from '../ascii/occupancy.ts'
import { frameBorders } from '../ascii/frame-borders.ts'
import { getPath } from '../ascii/pathfinder.ts'
import { allocateBoxRoutes, paintBoxRoute, type BoxRoute } from '../ascii/class-like-layout.ts'
import { TerminalDocument, type TerminalMarker } from '../ascii/terminal-document.ts'
import { renderMermaidASCIIWithReceipt } from '../ascii/index.ts'
import { renderMermaidASCIIWithMeta } from '../ascii/meta.ts'
import { terminalDocumentOf } from '../ascii/terminal-document.ts'
import { allocateTerminalRoute, paintTerminalRoute } from '../ascii/terminal-route.ts'
import { reserveGraphEdgeCapacity } from '../ascii/graph-capacity.ts'
import { convertToAsciiGraph } from '../ascii/converter.ts'
import { parseMermaid } from '../parser.ts'
import { gridToDrawingCoord } from '../ascii/grid-coordinates.ts'
import { drawBox } from '../ascii/draw.ts'
import { rectangleFromEdges } from '../shared/rectangle.ts'

describe('bounded terminal search occupancy', () => {
  test('current bounds follow replacement, deletion, cloning and clearing', () => {
    const cells = new OccupancyMap([['8,3', true], ['2,7', true], ['8,1', true]] as const)
    expect(Object.isFrozen(cells.extent)).toBe(true)
    cells.set('8,3', true)
    expect(cells.extent).toEqual({ maxX: 8, maxY: 7 })
    cells.delete('8,3')
    expect(cells.extent).toEqual({ maxX: 8, maxY: 7 })
    cells.delete('8,1')
    expect(cells.extent).toEqual({ maxX: 2, maxY: 7 })
    const clone = new OccupancyMap(cells)
    cells.clear()
    expect(cells.extent).toEqual({ maxX: 0, maxY: 0 })
    expect(clone.extent).toEqual({ maxX: 2, maxY: 7 })
    clone.delete('2,7')
    expect(clone.extent).toEqual({ maxX: 0, maxY: 0 })
  })

  test('releasing reservations restores fixed cells and both search bounds', () => {
    const fixed = fixedObstacles([{ x: 1, y: 0, width: 1, height: 2 }])
    const ports = new OccupancyMap()
    const obstacles = combinedOccupancy(fixed, ports)
    ports.set('1,1', true).set('8,3', true).set('2,7', true)
    expect(obstacles.extent).toEqual({ maxX: 8, maxY: 7 })
    ports.delete('8,3')
    expect(obstacles.extent).toEqual({ maxX: 2, maxY: 7 })
    ports.clear()
    expect(obstacles.extent).toEqual({ maxX: 1, maxY: 1 })
    expect(obstacles.has('1,1')).toBe(true)
    expect(obstacles.hasCell(1, 1)).toBe(true)
    expect(obstacles.hasCell(2, 7)).toBe(false)
    expect(getPath(obstacles, { x: 0, y: 0 }, { x: 2, y: 0 })).toHaveLength(7)
  })

  test('fixed ports outside the packed range do not alias in-range cells', () => {
    const ports = fixedObstacles([], [{ x: 0, y: 2 ** 26 }, { x: 1, y: -1 }])
    expect(ports.has('0,67108864')).toBe(true)
    expect(ports.hasCell(0, 2 ** 26)).toBe(true)
    expect(ports.hasCell(1, -1)).toBe(true)
    expect(ports.hasCell(1, 0)).toBe(false)
    expect(ports.hasCell(0, 2 ** 26 - 1)).toBe(false)
    expect(ports.has('01,-1')).toBe(false)
    expect(() => fixedObstacles([], [{ x: 1.5, y: 0 }])).toThrow('Occupancy keys must be integer x,y coordinates')
  })

  test.each([0, 2 ** 26])('fixed rectangles preserve holes, overlaps and row boundaries at offset %s', offset => {
    const boxes = [{ x: offset + 1, y: 1, width: 34, height: 3 }, { x: offset + 31, y: 2, width: 5, height: 3 }]
    const fixed = fixedObstacles(boxes, [{ x: offset, y: 5 }])
    expect(fixed.extent).toEqual({ maxX: offset + 35, maxY: 5 })
    for (let y = -1; y <= 6; y++) for (let x = -1; x <= 37; x++) {
      const expected = (y >= 1 && y < 4 && x >= 1 && x < 35) || (y >= 2 && y < 5 && x >= 31 && x < 36) || (x === 0 && y === 5)
      expect(fixed.hasCell(offset + x, y)).toBe(expected)
      expect(fixed.has(`${offset + x},${y}`)).toBe(expected)
    }
    expect(fixed.has('01,1')).toBe(false)
  })

  test.each([63, 64])('overlapping borders retain the last frame, axis and live entry permissions with %s frames', count => {
    const outer = { x: 1, y: 1, width: 5, height: 5 }
    const frames = Array.from({ length: count - 1 }, () => outer)
    frames.push({ x: 3, y: 0, width: 5, height: 4 })
    const borders = frameBorders(frames)!
    const entered = frames.map(() => true)
    for (let pass = 0; pass < 48; pass++) {
      const permitted = pass % 2 === 0
      entered[count - 1] = permitted
      // The final frame's left side cuts the earlier top, and its bottom
      // cuts the earlier right side. Neither corner permits travel.
      expect(borders.crosses(3, 1, 1, entered)).toBe(permitted)
      expect(borders.crosses(3, 1, 2, entered)).toBe(false)
      expect(borders.crosses(5, 3, 2, entered)).toBe(permitted)
      expect(borders.crosses(5, 3, 1, entered)).toBe(false)
      expect(borders.crosses(3, 3, 1, entered)).toBe(false)
      expect(borders.crosses(1, 1, 2, entered)).toBe(false)
      expect(borders.crosses(1, 3, 1, entered)).toBe(true)
      expect(borders.crosses(4, 2, 1, entered)).toBe(true)
    }
  })

  test.each([0, -1, 2 ** 26 - 1, 2 ** 26])('border permissions use packed-key identity at column %s', x => {
    const stride = 2 ** 26, entered = [false]
    const borders = frameBorders([{ x, y: 0, width: 1, height: 3 }])!
    for (let pass = 0; pass < 8; pass++) {
      expect(borders.crosses(x - 1, stride + 1, 1, entered)).toBe(false)
      expect(borders.crosses(x + 1, 1 - stride, 1, entered)).toBe(false)
      expect(borders.crosses(x, 3, 1, entered)).toBe(true)
      expect(borders.crosses(x + 1, 0, 2, entered)).toBe(true)
    }
  })

  test.each([[1024, 16], [1025, 16], [1024, 15]])('sparse and large border spans keep holes at width %s with %s lines', (width, count) => {
    const frames = Array.from({ length: count }, (_, i) => ({ x: i ? width - i : 0, y: 0, width: 1, height: 1024 }))
    const borders = frameBorders(frames)!
    const entered = frames.map(() => true)
    let open = 0
    for (let y = 0; y < 1024; y++) for (let x = width - 80; x < width; x++) {
      if (borders.crosses(x, y, 2, entered)) open++
    }
    expect(open).toBe((80 - count + 1) * 1024)
    expect(borders.crosses(0, 1, 1, entered)).toBe(true)
    expect(borders.crosses(width - 1, 1023, 1, entered)).toBe(false)
  })

  test('routing consumes occupancy and known bounds without an iterable node map', () => {
    const occupied = new Set(['1,0'])
    const occupancy = { has: (key: string) => occupied.has(key), extent: { maxX: 1, maxY: 0 } }
    expect(getPath(occupancy, { x: 0, y: 0 }, { x: 2, y: 0 })).toEqual([
      { x: 0, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }, { x: 2, y: 1 }, { x: 2, y: 0 },
    ])
  })
})

describe('allocated terminal routes', () => {
  const boxes = [{ id: 'A', x: 4, y: 4, width: 8, height: 6 }, { id: 'B', x: 30, y: 4, width: 8, height: 6 }]
  const relation = { id: 'AB', from: 'A', to: 'B' }
  const owner = { ...relation, kind: 'edge' as const }

  test('undersized faces fail before allocating coincident or corner ports', () => {
    const cramped = boxes.map(box => ({ ...box, height: 3 }))
    expect(() => allocateBoxRoutes(cramped, Array.from({ length: 4 }, (_, index) => ({ ...relation, id: `AB${index}` })), 'LR')).toThrow('port capacity')
  })

  test('routes retain immutable source labels, unit steps and both port normals', () => {
    const lines = ['original']
    const [route] = allocateBoxRoutes(boxes, [{ ...relation, lines }], 'LR')
    lines[0] = 'changed later'
    expect(route!.label!.lines).toEqual(['original'])
    expect(route!.relation.lines).toEqual(['original'])
    expect(Object.isFrozen(route)).toBe(true)
    expect(Object.isFrozen(route!.points)).toBe(true)
    expect(Object.isFrozen(route!.points[0])).toBe(true)
    expect(Object.isFrozen(route!.label)).toBe(true)
    expect(Object.isFrozen(route!.label!.lines)).toBe(true)
    expect(route!.points[0]).toEqual(route!.source)
    expect(route!.points.at(-1)).toEqual(route!.target)
    expect(route!.points[1]).toEqual({ x: route!.source.x + 1, y: route!.source.y })
    expect(route!.points.at(-2)).toEqual({ x: route!.target.x - 1, y: route!.target.y })
    for (let index = 1; index < route!.points.length; index++) {
      const a = route!.points[index - 1]!, b = route!.points[index]!
      expect(Math.abs(a.x - b.x) + Math.abs(a.y - b.y)).toBe(1)
    }
  })

  test('painting rejects fabricated routes or mismatched semantic endpoints before mutation', () => {
    const [route] = allocateBoxRoutes(boxes, [relation], 'LR')
    const document = new TerminalDocument()
    const forged = { relation, source: route!.source, target: route!.target, points: [] } as unknown as BoxRoute
    expect(() => paintBoxRoute(document, forged, owner, false)).toThrow('box allocation')
    expect(() => paintBoxRoute(document, { ...route!, points: [] }, owner, false)).toThrow('box allocation')
    expect(() => paintBoxRoute(document, route!, { ...owner, to: 'C' }, false)).toThrow('allocated endpoints')
    expect(document.occupiedCells).toBe(0)
    expect(document.regions()).toEqual([])
    paintBoxRoute(document, route!, owner, false)
    expect(document.regions().find(region => region.id === 'AB')?.ports).toEqual([
      { nodeId: 'A', ...route!.source, end: 'start' }, { nodeId: 'B', ...route!.target, end: 'end' },
    ])
  })

  test('box routes refuse late obstacles without partial ink or endpoint metadata', () => {
    const [route] = allocateBoxRoutes(boxes, [relation], 'LR'), doc = new TerminalDocument()
    const point = route!.points.at(-1)!
    doc.text(point.x, point.y, 'protected', { owner: { id: 'label', kind: 'node' } })
    const before = doc.serialize()
    expect(() => paintBoxRoute(doc, route!, owner, false)).toThrow('conflicts with admitted geometry')
    expect(doc.serialize()).toBe(before)
    expect(doc.regions().some(region => region.id === relation.id)).toBe(false)
  })
})

describe('exact physical terminal attachments', () => {
  const source = { nodeId: 'A', end: 'start' as const, side: 'R' as const, x: 0, y: 1 }
  const target = { nodeId: 'B', end: 'end' as const, side: 'L' as const, x: 6, y: 1 }
  const points = [1, 2, 3, 4, 5].map(x => ({ x, y: 1 }))
  const owner = { id: 'attachment', kind: 'edge' as const, from: 'A', to: 'B' }

  test('binds immutable border ports to complete outward-adjacent route ink', () => {
    const input = points.map(point => ({ ...point })), from = { ...source }
    const route = allocateTerminalRoute(owner.id, from, target, input)
    from.x = 20; input[0]!.x = 20
    expect(route.source.x).toBe(0)
    expect(route.points[0]!.x).toBe(1)
    expect(Object.isFrozen(route.points[0])).toBe(true)
    const doc = new TerminalDocument()
    doc.stroke(0, 1, 5, { owner: { id: 'A', kind: 'node' } })
    doc.stroke(6, 1, 5, { owner: { id: 'B', kind: 'node' } })
    expect(paintTerminalRoute(doc, route, owner, false, 'dotted')).toBe(true)
    expect(doc.regions().find(region => region.id === owner.id)?.ports).toEqual([source, target])
    for (let x = 1; x <= 5; x++) expect(doc.cell(x, 1)).toMatchObject({ glyph: '┈', stroke: { mask: 10 }, owners: [owner] })
    expect(doc.cell(0, 1)?.owners.map(element => element.id)).toEqual(['A'])
    expect(doc.cell(6, 1)?.owners.map(element => element.id)).toEqual(['B'])
    expect(doc.diagnostics).toEqual([])
  })

  test('late occupied text refuses the entire route without partial ink or attachment ports', () => {
    const route = allocateTerminalRoute(owner.id, source, target, points)
    const doc = new TerminalDocument()
    doc.text(4, 1, '界', { owner: { id: 'protected', kind: 'node' } })
    const before = { text: doc.serialize(), cells: doc.occupiedCells, regions: doc.regions(), width: doc.width, height: doc.height }
    expect(paintTerminalRoute(doc, route, owner, false)).toBe(false)
    expect({ text: doc.serialize(), cells: doc.occupiedCells, regions: doc.regions(), width: doc.width, height: doc.height }).toEqual(before)
    expect(doc.regions().some(region => region.id === owner.id)).toBe(false)
    expect(doc.diagnostics.map(diagnostic => diagnostic.code)).toEqual(['TERMINAL_TEXT_COLLISION'])
  })

  test('one immutable owner snapshot binds nested references across stroke and port admission', () => {
    let reads = 0
    const parent = { get id() { return ++reads === 1 ? 'first' : 'changed' }, kind: 'cluster' as const }
    const route = allocateTerminalRoute(owner.id, source, target, points), doc = new TerminalDocument()
    expect(paintTerminalRoute(doc, route, { ...owner, parent }, false)).toBe(true)
    expect(reads).toBe(1)
    expect(doc.regions().find(region => region.id === owner.id)).toMatchObject({ parentId: 'first', parentKind: 'cluster', ports: [source, target] })
    expect(doc.diagnostics).toEqual([])
  })

  test('allocated endpoint markers cannot change through their source definitions', () => {
    const marker: TerminalMarker = { shape: 'circle', direction: 'L' }
    const markers = [marker], from = { ...source, markers }
    const route = allocateTerminalRoute(owner.id, from, target, points), doc = new TerminalDocument()
    marker.shape = 'cross'; markers.push({ shape: 'filled-diamond' })
    expect(route.source.markers).toEqual([{ shape: 'circle', direction: 'L' }])
    expect(Object.isFrozen(route.source.markers)).toBe(true)
    expect(Object.isFrozen(route.source.markers![0])).toBe(true)
    expect(paintTerminalRoute(doc, route, owner, false)).toBe(true)
    markers.length = 0
    const admitted = doc.regions().find(region => region.id === owner.id)!.ports![0]!
    expect(admitted.markers).toEqual([{ shape: 'circle', direction: 'L' }])
    expect(Object.isFrozen(admitted.markers![0])).toBe(true)
  })

  test('a port extent overflow is refused before publishing route ink or ports', () => {
    const x = Number.MAX_SAFE_INTEGER
    const doc = new TerminalDocument()
    expect(() => {
      const route = allocateTerminalRoute(owner.id,
        { ...source, side: 'L', x }, { ...target, side: 'R', x: x - 4 },
        [x - 1, x - 2, x - 3].map(x => ({ x, y: 1 })))
      paintTerminalRoute(doc, route, owner, false)
    }).toThrow('physical ports')
    expect(doc.occupiedCells).toBe(0)
    expect(doc.regions()).toEqual([])
    expect({ width: doc.width, height: doc.height }).toEqual({ width: 0, height: 0 })
  })

  test('rejects discontinuity, inward approaches and forged endpoint evidence before painting', () => {
    expect(() => allocateTerminalRoute(owner.id, source, target, [points[0]!, points[4]!])).toThrow('contiguous')
    expect(() => allocateTerminalRoute(owner.id, source, target, [{ x: 2, y: 1 }, ...points.slice(1)])).toThrow('physical ports')
    const inward = [{ x: 1, y: 1 }, { x: 0, y: 1 }, ...[0, 1, 2, 3, 4, 5].map(x => ({ x, y: 2 })), { x: 5, y: 1 }]
    expect(() => allocateTerminalRoute(owner.id, source, target, inward)).toThrow('physical ports')
    const route = allocateTerminalRoute(owner.id, source, target, points), doc = new TerminalDocument()
    expect(() => paintTerminalRoute(doc, { ...route, points: [] }, owner, false)).toThrow('complete path allocation')
    expect(() => paintTerminalRoute(doc, route, { ...owner, to: 'wrong' }, false)).toThrow('physical endpoints')
    expect(doc.occupiedCells).toBe(0)
    expect(doc.regions()).toEqual([])
  })
})

test('an unarrowed Architecture face port connects to its card without inventing a branch', () => {
  const rendered = renderMermaidASCIIWithReceipt('architecture-beta\nservice a(server)[A]\nservice b(server)[B]\na:R --> L:b', { useAscii: true, colorMode: 'none' })
  const document = terminalDocumentOf(rendered)!
  const edge = document.regions().find(region => region.kind === 'edge')!
  const source = edge.ports!.find(port => port.end === 'start')!
  expect(document.cell(source.x - 1, source.y)?.owners.some(owner => owner.kind === 'node' && owner.id === 'a')).toBe(true)
  expect(document.cell(source.x, source.y)?.glyph).toBe('-')
  expect(document.cell(source.x, source.y)?.stroke?.mask).toBe(10)
  expect(document.cell(source.x + 1, source.y)?.owners.some(owner => owner.id === edge.id)).toBe(true)
})

// A face's allocated slots follow the side each route leaves to. A link
// that passes an intermediate node goes round it on the outer slot, so the
// direct links keep straight runs and nothing crosses (the
// preserve_order_of_definition golden: B --> A took B's upper slot round C,
// B --> C climbed across it into C and C --> A crossed it into A). An
// Architecture face of three links seats each on its partner's row where it
// has room (official Architecture #1: MCP's evenly spaced slots made DB1 and
// DB2 jog a row into it).
test.each([
  { name: 'preserve_order_of_definition', source: 'graph LR\nA\nB\nB --> A\nA --> A\nB --> C\nC --> A', straight: ['B->C', 'C->A'] },
  { name: 'backlink_from_top', source: 'graph LR\nA --> B\nB --> C\nA --> C\nB --> D\nD --> C', straight: ['A->B', 'B->D', 'D->C'] },
  { name: 'official Architecture #1', source: 'architecture-beta\n    group api(cloud)[API]\n    service db1(database)[DB1] in api\n    service db2(database)[DB2] in api\n    service db3(database)[DB3] in api\n    service mcp(server)[MCP] in api\n    db1:R --> L:mcp\n    db2:R --> L:mcp\n    db3:R --> L:mcp\n    align column db1 db2 db3', straight: ['db1->mcp', 'db2->mcp'] },
])('a face seats its links so the direct ones run straight, crossing nothing ($name)', ({ source, straight }) => {
  for (const useAscii of [false, true]) {
    const { regions } = renderMermaidASCIIWithMeta(source, { useAscii, colorMode: 'none' })
    const edges = regions.filter(region => region.kind === 'edge' && region.from !== region.to)
    const cells = new Map(edges.map(edge => [edge.id, new Set((edge.ownedCellSpans ?? []).flatMap(span => Array.from({ length: span.end - span.start }, (_, i) => `${span.start + i},${span.row}`)))]))
    const shared: string[] = []
    for (let i = 0; i < edges.length; i++) for (let j = i + 1; j < edges.length; j++) {
      const a = cells.get(edges[i]!.id)!, b = cells.get(edges[j]!.id)!
      for (const cell of a) if (b.has(cell) && edges[i]!.from !== edges[j]!.from && edges[i]!.to !== edges[j]!.to) shared.push(`${edges[i]!.id} x ${edges[j]!.id} at ${cell}`)
    }
    expect(shared).toEqual([])
    for (const id of straight) {
      const [from, to] = id.split('->')
      const edge = edges.find(region => region.from === from && region.to === to)!
      expect(new Set((edge.ownedCellSpans ?? []).map(span => span.row)).size).toBe(1)
    }
  }
})

test.each(['LR', 'RL', 'TD', 'BT'] as const)('terminal escape capacity grows the trailing spacer, not an adjacent body (%s)', direction => {
  const horizontal = direction === 'LR' || direction === 'RL', reverse = direction === 'RL' || direction === 'BT'
  const graph = convertToAsciiGraph(parseMermaid('flowchart LR\nA --> B\nA --> B\nA --> B'), {
    useAscii: false, paddingX: 3, paddingY: 3, boxBorderPadding: 1, graphDirection: horizontal ? 'LR' : 'TD',
  })
  graph.nodes[0]!.gridCoord = horizontal ? { x: reverse ? 3 : 0, y: 0 } : { x: 0, y: reverse ? 3 : 0 }
  graph.nodes[1]!.gridCoord = horizontal ? { x: reverse ? 0 : 3, y: 0 } : { x: 0, y: reverse ? 0 : 3 }
  graph.columnWidth = new Map([[0, 1], [1, 5], [2, 1], [3, 1], [4, 5], [5, 1]])
  graph.rowHeight = new Map([[0, 1], [1, 5], [2, 1], [3, 1], [4, 5], [5, 1]])
  const measure = () => new Map(graph.nodes.map(node => {
    const origin = gridToDrawingCoord(graph, node.gridCoord!), body = drawBox(node, graph)
    return [node, rectangleFromEdges(origin.x, origin.y, origin.x + body.width - 1, origin.y + body.height - 1)] as const
  }))
  const before = measure()
  reserveGraphEdgeCapacity(graph, measure, new Set(graph.edges))
  const after = measure(), [min, max] = horizontal ? ['x', 'right'] as const : ['y', 'bottom'] as const
  const intervals = graph.nodes.map(node => {
    const old = before.get(node)!, current = after.get(node)!
    expect(current[max] - current[min]).toBe(old[max] - old[min])
    return [current[min], current[max]] as const
  }).sort((a, b) => a[0] - b[0])
  // Three independently allocated contacts need two approach cells, a bend
  // cell, and two lanes each. The body painter is the dimension oracle.
  expect(intervals[1]![0] - intervals[0]![1]).toBeGreaterThanOrEqual(9)
})
