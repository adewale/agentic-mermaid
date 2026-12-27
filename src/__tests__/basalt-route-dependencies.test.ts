import type { RouteBlocker } from '../types.ts'
import { expect, test } from 'bun:test'
import '../index.ts'
import { createRouteProducerLanes } from '../basalt/graph/route/contract-lanes.ts'
import { directLaneGeometryBlockers } from '../layout/route-lanes.ts'
import { withPlacedRoutes } from './helpers/placed-routes.ts'

test('a repeated lane query follows an entering route, its caption and nested rollback', () => {
  withPlacedRoutes('flowchart TD\nA --> B\nC -->|caption| D', ({ state }) => {
    const lanes = createRouteProducerLanes(state, undefined, true)
    // A clear strip outside all the original frames. It must depend on
    // its empty space even before the first blocker has arrived.
    const ask = (kinds: RouteBlocker['kind'][]) => {
      expect(lanes.blocked(0, -500, -500, -100, lanes.axis)).toBe(kinds.length > 0)
      const blockers = directLaneGeometryBlockers(lanes.read, 0, -500, -500, -100, lanes.axis)
      expect(blockers.map(b => b.kind)).toEqual(kinds)
    }
    ask([])
    const outer = state.checkpoint()
    state.setRoute(1, [{ x: -500, y: -480 }, { x: -500, y: -150 }])
    ask(['channel'])
    const inner = state.checkpoint()
    state.setLabel(1, { x: -500, y: -300 })
    ask(['label', 'channel'])
    state.setRoute(1, [{ x: -800, y: -480 }, { x: -800, y: -150 }])
    ask(['label'])
    state.rollback(inner)
    ask(['channel'])
    state.rollback(outer)
    ask([])
  })
})
