import { describe, expect, it } from 'bun:test'
import { measureLabelGeometryConflicts, measureRenderedLabelConflicts, movingCaptionScore } from '../layout/label-conflicts.ts'
import { positionedCaptionAccess } from '../layout/caption-geometry.ts'
import { labelSeatPaintContext, labelShafts, orthogonalShaftInk } from '../layout/graph-paint-support.ts'
import { bindLayoutRouteEligibility, withRouteMarkerCache } from '../layout/route-marker-clearance.ts'
import { graphEdgeTextBlock } from '../graph-text.ts'
import { resolveRenderStyle } from '../styles.ts'
import { positionedToRenderedLayout } from '../agent/layout-to-rendered.ts'
import { measureQuality } from '../agent/quality.ts'
import { toFinite } from '../agent/types.ts'
import type { PositionedEdge, PositionedGraph, PositionedGroup, PositionedNode } from '../types.ts'
import { rectangleFromEdges } from '../shared/rectangle.ts'

const style = resolveRenderStyle()

type CaptionGraph = Parameters<typeof positionedCaptionAccess>[0]
/** The shared conflict count Basalt's stages read, over positioned rows. */
function measureLabelConflicts(graph: CaptionGraph, paint: typeof style, involved?: ReadonlySet<number>) {
  return measureLabelGeometryConflicts(positionedCaptionAccess(graph, paint), paint, involved)
}
/** Whether `trial` routes add a conflict among the `involved` edges, each
 * side counted afresh as Basalt's arrival trials count it. */
function addsLabelConflicts(graph: CaptionGraph, trial: PositionedEdge[], paint: typeof style, involved: ReadonlySet<number>): boolean {
  return measureLabelConflicts({ ...graph, edges: trial }, paint, involved).total > measureLabelConflicts(graph, paint, involved).total
}
/** A fresh roster the layout owns, as route extraction fills it. */
function createLayoutRouteEdges(paint: typeof style): PositionedEdge[] {
  const edges: PositionedEdge[] = []
  bindLayoutRouteEligibility(edges, paint)
  return edges
}

function edge(overrides: Partial<PositionedEdge> = {}): PositionedEdge {
  return {
    source: 'A', target: 'B', style: 'solid', hasArrowStart: false, hasArrowEnd: true,
    points: [{ x: 0, y: 300 }, { x: 200, y: 300 }], ...overrides,
  }
}

function labeled(overrides: Partial<PositionedEdge> = {}): PositionedEdge {
  // A retained 24x14 text block renders as a 40x30 pill, at x=80..120,
  // y=85..115. The fixture avoids depending on font measurement estimates.
  return edge({
    label: 'label', labelPosition: { x: 100, y: 100 },
    labelBlock: { ...graphEdgeTextBlock('label', style), width: 24, height: 14 },
    ...overrides,
  })
}

function node(overrides: Partial<PositionedNode> = {}): PositionedNode {
  return { id: 'A', label: 'A', shape: 'rectangle', x: 90, y: 90, width: 20, height: 20, ...overrides }
}

describe('rendered edge label conflicts', () => {
  it('reads caller-owned shaft coordinates and CSS at each placement query', () => {
    let y = 10, width = '2px'
    const peer = edge({ points: [{ x: 10, get y() { return y } }, { x: 30, get y() { return y } }],
      inlineStyle: { get 'stroke-width'() { return width } } })
    const ink = labelShafts([peer], style)
    expect(ink(peer)).toEqual([rectangleFromEdges(10, 9, 30, 11)])
    y = 30
    width = '6px'
    expect(ink(peer)).toEqual([rectangleFromEdges(10, 27, 30, 33)])
    width = 'var(--foreign-width)'
    expect(ink(peer)).toBeUndefined()
    peer.inlineStyle!.stroke = 'transparent'
    expect(ink(peer)).toEqual([])
  })
  // Layout-owned routes and captions keep measured paint between queries. A
  // paint change on the same route or at the same caption point must never be
  // served from that reuse, whichever field carries it.
  it.each([
    ['stroke width', (peer: PositionedEdge) => { peer.inlineStyle = { 'stroke-width': '6px' } }],
    ['thick style', (peer: PositionedEdge) => { peer.style = 'thick' }],
  ] as const)('re-measures an owned route after a %s change on the same points', (_case, edit) => {
    withRouteMarkerCache(() => {
      const edges = createLayoutRouteEdges(style)
      const peer = edge()
      edges.push(peer)
      const ink = labelShafts(edges, style)
      const before = ink(peer)
      edit(peer)
      expect(ink(peer)).toEqual(orthogonalShaftInk(peer, style))
      expect(ink(peer)).not.toEqual(before)
    })
  })
  it('checks the proposed coordinates and live paint even with a shallow-frozen route', () => {
    withRouteMarkerCache(() => {
      const paint = { ...style, lineWidth: 2, edgeBendRadius: 0, edgeStrokeColor: '#000' }
      const edges = createLayoutRouteEdges(paint), peer = edge()
      edges.push(peer)
      const ink = labelShafts(edges, paint)
      const proposed = [{ x: 0, y: 50 }, { x: 100, y: 50 }]
      Object.freeze(proposed)
      expect(ink(peer, proposed)).toEqual([rectangleFromEdges(0, 49, 100, 51)])
      proposed[1]!.y = 80
      expect(ink(peer, proposed)).toBeUndefined()
      proposed[0]!.y = 80
      paint.lineWidth = 6
      expect(ink(peer, proposed)).toEqual([rectangleFromEdges(0, 77, 100, 83)])
      paint.edgeStrokeColor = 'transparent'
      expect(ink(peer, proposed)).toEqual([])
      paint.edgeBendRadius = 4
      expect(ink(peer, proposed)).toBeUndefined()
    })
  })

  it('refuses an unpaid caption change and retains the paid shaft on rollback', () => {
    withRouteMarkerCache(() => {
      const edges = createLayoutRouteEdges(style), peer = labeled()
      edges.push(peer)
      let budget = 48 // 16 plus 16 for each endpoint
      const ink = labelShafts(edges, style, units => {
        if (units > budget) return false
        budget -= units
        return true
      }, 'route-finishing')
      const original = peer.labelPosition
      expect(ink(peer)).toHaveLength(1)
      peer.labelPosition = { x: 180, y: 100 }
      expect(ink(peer)).toBeUndefined()
      peer.labelPosition = original
      expect(ink(peer)).toHaveLength(1)
    })
  })

  it('re-measures a caption after its text block changes at the same point', () => {
    const owner = labeled()
    const paint = labelSeatPaintContext([], [owner], [], style, () => true)!
    const before = paint.label(owner, owner.labelPosition!)!
    owner.labelBlock = { ...owner.labelBlock!, width: owner.labelBlock!.width + 40 }
    const after = paint.label(owner, owner.labelPosition!)!
    expect(after.right - after.x).toBeCloseTo(before.right - before.x + 40, 9)
  })
  // The paint proof the label rescue reads refuses a seat across a frame
  // line, as the seat rule counts it (xmiksay#397's "Notify / page" was
  // rescued off a route onto zone-2's right frame).
  it.each([
    ['clear of the frame', 100, true],
    ['across the frame line', 150, false],
    ['inside the frame, below its band', 200, true],
  ] as const)('a rescue seat %s', (_case, x, clear) => {
    const owner = labeled()
    const group: PositionedGroup = { id: 'G', label: 'G', x: 150, y: 0, width: 200, height: 400, headerHeight: 28, children: [] }
    const paint = labelSeatPaintContext([], [owner], [group], style, () => true)!
    expect(paint.clear(owner, { x, y: 100 }, new Map())).toBe(clear)
  })
  it('counts another collision even when an existing collision already has zero clearance', () => {
    const first = edge({ points: [{ x: 90, y: 0 }, { x: 90, y: 200 }] })
    const second = edge({ points: [{ x: 110, y: 0 }, { x: 110, y: 200 }] })
    expect(measureLabelConflicts({ nodes: [], edges: [labeled(), first] }, style)).toEqual({
      total: 1, labelLabel: 0, labelNode: 0, labelEdge: 1, labelGroup: 0,
    })
    expect(measureLabelConflicts({ nodes: [], edges: [labeled(), first, second] }, style)).toEqual({
      total: 2, labelLabel: 0, labelNode: 0, labelEdge: 2, labelGroup: 0,
    })
  })

  it('counts label pairs once and includes their eight-pixel padding', () => {
    // The text bands do not overlap, but their padded pills overlap by 4px.
    const other = labeled({ labelPosition: { x: 136, y: 100 } })
    expect(measureLabelConflicts({ nodes: [], edges: [labeled(), other] }, style)).toEqual({
      total: 1, labelLabel: 1, labelNode: 0, labelEdge: 0, labelGroup: 0,
    })
  })

  it('scopes proposal scoring to changed labels or routes without counting unrelated collisions', () => {
    const positioned = {
      nodes: [node(), node({ id: 'far', x: 290 })],
      edges: [
        labeled(), labeled({ labelPosition: { x: 136, y: 100 } }),
        edge({ points: [{ x: 90, y: 0 }, { x: 90, y: 200 }] }),
        edge({ points: [{ x: 110, y: 0 }, { x: 110, y: 200 }] }),
        labeled({ labelPosition: { x: 300, y: 100 } }),
        edge({ points: [{ x: 300, y: 0 }, { x: 300, y: 200 }] }),
      ],
    }
    expect(measureLabelConflicts(positioned, style, new Set([2]))).toEqual({ total: 1, labelLabel: 0, labelNode: 0, labelEdge: 1, labelGroup: 0 })
    expect(measureLabelConflicts(positioned, style, new Set([0]))).toEqual({ total: 4, labelLabel: 1, labelNode: 1, labelEdge: 2, labelGroup: 0 })
    expect(measureLabelConflicts(positioned, style, new Set([1, 2]))).toEqual({ total: 2, labelLabel: 1, labelNode: 0, labelEdge: 1, labelGroup: 0 })
    expect(measureLabelConflicts(positioned, style, new Set([4]))).toEqual({ total: 2, labelLabel: 0, labelNode: 1, labelEdge: 1, labelGroup: 0 })
    expect(measureLabelConflicts(positioned, style, new Set())).toEqual({ total: 0, labelLabel: 0, labelNode: 0, labelEdge: 0, labelGroup: 0 })
  })

  it('retains a peer caption over the fixed route when the moving caption leaves the conflict', () => {
    withRouteMarkerCache(() => {
      const edges = createLayoutRouteEdges(style)
      const owner = labeled({ points: [{ x: 0, y: 100 }, { x: 300, y: 100 }] })
      // Invisible shaft, visible midpoint caption. The bent shaft enters the
      // moving caption twice but contributes one pair.
      edges.push(labeled({ style: 'invisible', labelPosition: undefined, points: [{ x: 100, y: 0 }, { x: 100, y: 200 }] }),
        owner, edge({ points: [{ x: 90, y: 0 }, { x: 90, y: 150 }, { x: 110, y: 150 }, { x: 110, y: 0 }] }))
      const title: PositionedGroup = { id: 'g', label: 'g', x: 0, y: 80, width: 200, height: 150, headerHeight: 30, children: [] }
      const groups: PositionedGroup[] = [{ ...title, id: 'region', concurrencyRegion: true, children: [title] }]
      const score = movingCaptionScore(owner, { edges, nodes: [node()], groups }, style)!
      expect(score()).toEqual({ total: 5, labelLabel: 1, labelNode: 1, labelEdge: 2, labelGroup: 1 })
      owner.labelPosition = { x: 270, y: 100 }
      expect(score()).toEqual({ total: 1, labelLabel: 0, labelNode: 0, labelEdge: 1, labelGroup: 0 })
    })
  })

  it('reprojects implicit midpoints for an arrival and reads the live route after rejection', () => {
    withRouteMarkerCache(() => {
      const edges = createLayoutRouteEdges(style), involved = new Set([0])
      const arrival = labeled({ labelPosition: undefined })
      edges.push(arrival)
      const trial = [{ ...arrival, points: [{ x: 0, y: 100 }, { x: 200, y: 100 }] }]
      const graph = { edges, nodes: [node()] }
      expect(addsLabelConflicts(graph, trial, style, involved)).toBe(true)
      // The first proposal was rejected. A new peer now blocks the old
      // midpoint too, so the same move no longer adds a conflict.
      graph.nodes.push(node({ id: 'far', y: 290 }))
      expect(addsLabelConflicts(graph, trial, style, involved)).toBe(false)
    })
  })

  it('does not infer shared semantic label ownership from a bundle or matching text', () => {
    const bundled = labeled({ routeCertificate: { invariant: 'bundle', edgeIndex: 0, routeClass: 'primary-forward', bendCount: 1 } })
    const sibling = labeled({ target: 'C', routeCertificate: { invariant: 'bundle', edgeIndex: 1, routeClass: 'primary-forward', bendCount: 1 } })
    expect(measureLabelConflicts({ nodes: [], edges: [bundled, sibling] }, style).labelLabel).toBe(1)
  })

  it('includes own endpoint nodes when their bodies overlap the pill', () => {
    expect(measureLabelConflicts({ nodes: [node(), node({ id: 'B' })], edges: [labeled()] }, style)).toEqual({
      total: 2, labelLabel: 0, labelNode: 2, labelEdge: 0, labelGroup: 0,
    })
  })

  it('excludes the own route and counts each other route only once', () => {
    const own = labeled({ points: [{ x: 0, y: 100 }, { x: 200, y: 100 }] })
    const other = edge({ points: [{ x: 90, y: 0 }, { x: 90, y: 100 }, { x: 110, y: 100 }, { x: 110, y: 200 }] })
    expect(measureLabelConflicts({ nodes: [], edges: [own, other] }, style)).toEqual({
      total: 1, labelLabel: 0, labelNode: 0, labelEdge: 1, labelGroup: 0,
    })
  })

  it('counts invisible link labels while ignoring invisible shafts', () => {
    const invisible = edge({ style: 'invisible', points: [{ x: 100, y: 0 }, { x: 100, y: 200 }] })
    expect(measureLabelConflicts({ nodes: [], edges: [labeled(), invisible] }, style).total).toBe(0)
    expect(measureLabelConflicts({ nodes: [node()], edges: [labeled({ style: 'invisible' })] }, style).labelNode).toBe(1)
  })

  it('matches the rendered path-midpoint fallback when a label has no placement', () => {
    const unplaced = labeled({ labelPosition: undefined, points: [{ x: 0, y: 100 }, { x: 200, y: 100 }] })
    expect(measureLabelConflicts({ nodes: [node()], edges: [unplaced] }, style).labelNode).toBe(1)
  })

  it('ignores boundary contacts and half-pixel grazes for labels and nodes', () => {
    for (const x of [120, 119.75, 119.5]) {
      expect(measureLabelConflicts({ nodes: [node({ x, width: 20 })], edges: [labeled()] }, style).total).toBe(0)
    }
    expect(measureLabelConflicts({ nodes: [node({ x: 119.4, width: 20 })], edges: [labeled()] }, style).labelNode).toBe(1)
    expect(measureLabelConflicts({ nodes: [], edges: [labeled(), labeled({ labelPosition: { x: 139.5, y: 100 } })] }, style).total).toBe(0)
  })

  it('uses a physical half-pixel path tolerance and handles diagonal segments', () => {
    for (const x of [120, 119.75, 119.5]) {
      const grazing = edge({ points: [{ x, y: -100000 }, { x, y: 100000 }] })
      expect(measureLabelConflicts({ nodes: [], edges: [labeled(), grazing] }, style).total).toBe(0)
    }
    const entering = edge({ points: [{ x: 119.4, y: -100000 }, { x: 119.4, y: 100000 }] })
    const diagonal = edge({ points: [{ x: 0, y: 0 }, { x: 200, y: 200 }] })
    expect(measureLabelConflicts({ nodes: [], edges: [labeled(), entering, diagonal] }, style).labelEdge).toBe(2)
  })

  it('ignores empty labels, degenerate paths, and the four-pixel halo outside the pill', () => {
    const point = edge({ points: [{ x: 100, y: 100 }, { x: 100, y: 100 }] })
    const haloOnly = edge({ points: [{ x: 123, y: 0 }, { x: 123, y: 200 }] })
    expect(measureLabelConflicts({ nodes: [], edges: [labeled(), point, haloOnly, labeled({ label: '' })] }, style).total).toBe(0)
  })
})

function graph(edges: PositionedEdge[], nodes: PositionedNode[] = []): PositionedGraph {
  return { edges, nodes, width: 400, height: 400, groups: [] }
}

describe('label conflict projections share geometry', () => {
  it('retains subpixel node bounds on both sides of the half-pixel conflict threshold', () => {
    // Pill right edge=120.25. The first box intrudes 0.55px, while the
    // second intrudes 0.25px; rounding either node x to 120 erases the distinction.
    for (const [x, expected] of [[119.7, 1], [120, 0]] as const) {
      const positioned = graph([labeled({ labelPosition: { x: 100.25, y: 100.25 } })], [node({ x, y: 90.25, width: 20.25, height: 20.25 })])
      const layout = positionedToRenderedLayout(positioned, 'flowchart')
      expect(layout.nodes[0]!.x).toBe(toFinite(positioned.nodes[0]!.x))
      expect(layout.nodes[0]!.y).toBe(toFinite(positioned.nodes[0]!.y))
      expect(layout.nodes[0]!.w).toBe(toFinite(positioned.nodes[0]!.width))
      expect(layout.nodes[0]!.h).toBe(toFinite(positioned.nodes[0]!.height))
      expect(measureLabelConflicts(positioned, style).labelNode).toBe(expected)
      expect(measureRenderedLabelConflicts(layout)).toEqual(measureLabelConflicts(positioned, style))
    }
  })

  it('projects the rendered midpoint fallback with retained label measurements', () => {
    const unplaced = labeled({ labelPosition: undefined, points: [{ x: 0.25, y: 100.25 }, { x: 200.25, y: 100.25 }] })
    const positioned = graph([unplaced], [node({ x: 90.25, y: 90.25 })])
    const layout = positionedToRenderedLayout(positioned, 'flowchart')
    expect(layout.edges[0]!.label).toMatchObject({ x: 100.25, y: 100.25, text: 'label', bounds: { x: 88.25, y: 93.25, w: 24, h: 14 } })
    expect(measureLabelConflicts(positioned, style).labelNode).toBe(1)
    expect(measureRenderedLabelConflicts(layout)).toEqual(measureLabelConflicts(positioned, style))
    expect(measureQuality(layout).labelConflicts).toEqual(measureLabelConflicts(positioned, style))
  })

  for (const kind of ['flowchart', 'state'] as const) {
    it(`${kind}: matches positioned and public padded-pill counts`, () => {
      const positioned = graph([
        labeled(), labeled({ target: 'C', labelPosition: { x: 136, y: 100 } }),
        edge({ points: [{ x: 90, y: 0 }, { x: 90, y: 200 }] }),
        edge({ style: 'invisible', points: [{ x: 110, y: 0 }, { x: 110, y: 200 }] }),
      ], [node()])
      const layout = positionedToRenderedLayout(positioned, kind)
      const counts = { total: 3, labelLabel: 1, labelNode: 1, labelEdge: 1, labelGroup: 0 }
      expect(measureLabelConflicts(positioned, style)).toEqual(counts)
      expect(measureRenderedLabelConflicts(layout)).toEqual(counts)
      expect(measureQuality(layout).labelConflicts).toEqual(counts)
    })
  }

  it('public counts distinguish additional conflicts when minimum clearance stays zero', () => {
    const first = edge({ points: [{ x: 90, y: 0 }, { x: 90, y: 200 }] })
    const second = edge({ points: [{ x: 110, y: 0 }, { x: 110, y: 200 }] })
    const one = measureQuality(positionedToRenderedLayout(graph([labeled(), first]), 'flowchart'))
    const two = measureQuality(positionedToRenderedLayout(graph([labeled(), first, second]), 'flowchart'))
    expect(one.labelEdgeProximity).toBe(0)
    expect(two.labelEdgeProximity).toBe(0)
    expect(one.labelConflicts?.total).toBe(1)
    expect(two.labelConflicts?.total).toBe(2)
  })

  it('public clearance ignores hidden shafts while their labels still count', () => {
    const crossing = edge({ style: 'invisible', points: [{ x: 100, y: 0 }, { x: 100, y: 200 }] })
    const visibleLabel = measureQuality(positionedToRenderedLayout(graph([labeled(), crossing]), 'flowchart'))
    expect(visibleLabel.labelEdgeProximity).toBe(Infinity)
    expect(visibleLabel.labelConflicts?.total).toBe(0)
    const hiddenShaftLabel = measureQuality(positionedToRenderedLayout(graph([labeled({ style: 'invisible' })], [node()]), 'flowchart'))
    expect(hiddenShaftLabel.labelConflicts?.labelNode).toBe(1)
  })

  it('measures specialized text footprints without inventing pills or missing measurements', () => {
    const layout = positionedToRenderedLayout(graph([labeled()], [node()]), 'flowchart')
    for (const kind of ['class', 'er', 'sequence'] as const) {
      const other = { ...layout, kind }
      expect(measureRenderedLabelConflicts(other)?.labelNode).toBe(1)
      expect(measureQuality(other).labelMeasurement.measuredEdges).toBe(1)
    }
    delete layout.edges[0]!.label!.bounds
    expect(measureQuality(layout).labelConflicts).toBeUndefined()
    expect(measureQuality(layout).labelMeasurement.unmeasuredEdges).toBe(1)
  })
})

describe('captions over group titles and frames', () => {
  // The caption's pill spans x=80..120, y=85..115 (see labeled()).
  const frame = (overrides: Partial<PositionedGroup> = {}): PositionedGroup =>
    ({ id: 'G', label: 'G', x: 0, y: 0, width: 300, height: 300, headerHeight: 28, children: [], ...overrides })
  it.each([
    ['on the title band', frame({ y: 80 }), 1],
    ['across the left side', frame({ x: 100, y: 0 }), 1],
    ['across the bottom side', frame({ y: -200 }), 1],
    ['inside the body', frame(), 0],
    ['outside the frame', frame({ x: 200 }), 0],
    ['across a concurrency region, which draws no box', frame({ x: 100, concurrencyRegion: true }), 0],
  ] as const)('a caption %s', (_name, group, expected) => {
    const positioned: PositionedGraph = { nodes: [], edges: [labeled()], groups: [group], width: 400, height: 400 }
    const counts = { total: expected, labelLabel: 0, labelNode: 0, labelEdge: 0, labelGroup: expected }
    expect(measureLabelConflicts(positioned, style)).toEqual(counts)
    // The public projection carries the producer's title band, so the rubric
    // and measureQuality count the same conflicts.
    const layout = positionedToRenderedLayout(positioned, 'flowchart')
    expect(measureRenderedLabelConflicts(layout)).toEqual(counts)
    expect(measureQuality(layout).labelConflicts).toEqual(counts)
  })
})
