import { describe, expect, test } from 'bun:test'
import { denseDag, diamondFan } from '../../eval/degenerate-etn/generators.ts'
import '../index.ts' // installs the built-in families and their Basalt layouts
import { parseMermaid } from '../parser.ts'
import { findRouteHitches } from '../route-contracts.ts'
import { assessLayout, hardViolations } from '../layout-rubric.ts'
import { runRouteGraphStages } from '../basalt/graph/route/pipeline.ts'
import { finishRouteContracts } from '../basalt/graph/route/finish.ts'
import type { RouteStorage } from '../basalt/graph/route/model.ts'
import { graphLayout, withPlacedRoutes } from './helpers/placed-routes.ts'

/** Basalt's routed storage for `source`, after every route stage has run,
 * including the final closer. `use` reads it inside the request's scopes. */
function withRoutedStorage<T>(source: string, use: (state: RouteStorage) => T): T {
  return withPlacedRoutes(source, ({ state, tracks }) => { runRouteGraphStages(state, tracks); return use(state) })
}
const routedEdges = (state: RouteStorage) => JSON.stringify(state.edges.map(edge => [state.pathPoints(edge.path), edge.presentation.routeCertificate, edge.label === undefined ? undefined : state.point(edge.label)]))

describe('final route-contract closer invariants (issue #88)', () => {
  test('dense parallel lanes remain proved and byte-idempotent when shared lanes block straightening', () => {
    const source = denseDag(1656), graph = parseMermaid(source)
    const positioned = graphLayout(source).layout.positioned
    const parallel = positioned.edges.filter(item => item.source === 'N1' && item.target === 'N4')
    const blocked = positioned.edges.find(item => item.source === 'N0' && item.target === 'N1')!

    // The labeled diamond pair now has certified parallel lanes. A feedback
    // edge in the same graph still has its direct lane blocked by settled
    // channels and labels. Closing either proof again must preserve every byte.
    expect(hardViolations(assessLayout(graph, positioned))).toEqual([])
    expect(findRouteHitches(positioned, graph)).toEqual([])
    expect(parallel).toHaveLength(2)
    for (const edge of parallel) expect(edge.routeCertificate?.invariant).toBe('bundle')
    expect(blocked.routeCertificate?.directLaneClear).toBe(false)
    expect(blocked.routeCertificate?.directLaneBlockedBy?.some(blocker => blocker.kind === 'channel' || blocker.kind === 'label')).toBe(true)
    withRoutedStorage(source, state => {
      const once = routedEdges(state)
      finishRouteContracts(state)
      expect(routedEdges(state)).toBe(once)
    })
  })

  test('a context-only regression keeps its bend when settled label halos conflict', () => {
    const source = diamondFan(79), graph = parseMermaid(source)
    const positioned = graphLayout(source).layout.positioned
    const edge = positioned.edges.find(item => item.source === 'D' && item.target === 'T3')!

    // Under the legacy 2px label clearance this BT edge has a straight lane.
    // The final closer's label-halo clearance refuses it because the settled
    // D->T2 pill sits inside the halo, so the edge keeps its bend, and its
    // certificate names that label as the blocker.
    const certificate = edge.routeCertificate
    expect({
      points: edge.points.length,
      invariant: certificate?.invariant,
      directLaneClear: certificate?.directLaneClear,
      blockedByNeighbourLabel: certificate?.directLaneBlockedBy?.some(b => b.kind === 'label' && b.id === 'D->T2'),
    }).toEqual({ points: 4, invariant: 'explained-detour', directLaneClear: false, blockedByNeighbourLabel: true })
    expect(findRouteHitches(positioned, graph)).toEqual([])
    withRoutedStorage(source, state => {
      const once = routedEdges(state)
      finishRouteContracts(state)
      expect(routedEdges(state)).toBe(once)
    })
  })

  test('closing a synthetic hitch conserves identity and renews its certificate', () => {
    withRoutedStorage('flowchart LR\n  A --> B', state => {
      const edge = state.edges[0]!
      const [start, end] = state.pathPoints(edge.path)
      expect(state.pathPoints(edge.path)).toHaveLength(2)
      const middle = (start!.x + end!.x) / 2
      state.setRoute(0, [
        start!,
        { x: middle, y: start!.y },
        { x: middle, y: start!.y + 10 },
        { x: end!.x, y: start!.y + 10 },
        end!,
      ])
      const { straightened: _straightened, ...savedCertificate } = edge.presentation.routeCertificate!
      const staleCertificate = {
        ...savedCertificate,
        invariant: 'explained-detour' as const,
        bendCount: 3,
        directLaneClear: false,
        directLaneBlockedBy: [{ kind: 'span' as const, id: 'synthetic-stale-certificate' }],
      }
      state.setRouteCertificate(0, staleCertificate)
      const identity = state.edges.map(item => [item.owner, item.from, item.to, item.presentation.edgeIndex])

      finishRouteContracts(state)

      const closed = state.edges[0]!
      expect(state.edges.map(item => [item.owner, item.from, item.to, item.presentation.edgeIndex])).toEqual(identity)
      expect(state.pathPoints(closed.path)).toEqual([start!, end!])
      expect(closed.presentation.routeCertificate).not.toBe(staleCertificate)
      expect(closed.presentation.routeCertificate).toMatchObject({ invariant: 'straight', bendCount: 0, directLaneClear: true })
      expect(closed.presentation.routeCertificate).not.toHaveProperty('directLaneBlockedBy')
    })
  })
})
